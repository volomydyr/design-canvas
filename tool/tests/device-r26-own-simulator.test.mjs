/**
 * The project's own iOS Simulator (device/own-simulator.mjs): a device run whose settings ask for one (`simulator.own`) and name
 * no simulator makes one for the project once, from the running iPhone that has the app, installs the app on it, starts it
 * without a window and records its UDID in design-canvas/settings.json; a later run, a run that names a phone, or settings that
 * do not ask for one never make another. And the canvas server's
 * app channel keeps one line per device, so the same app open on another simulator neither answers this run's commands nor
 * takes their line; the rn-probe driver names its phone on every command and wait.
 *
 * No simulator starts: a stand-in `simctl`; the channel runs on a real local canvas server with Node's WebSocket as the apps.
 *
 *   node --test tool/tests/device-r26-own-simulator.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { ownAppIds } from "../capture-device.mjs";
import { createProbeDriver } from "../drivers/rn-probe.mjs";
import { ensureOwnSimulator, ownName, ownOrShared, wantsOwn } from "../device/own-simulator.mjs";
import { channelClient } from "../server/app-channel.mjs";

const TOOL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const SHARED = "6DE4CBFA-A539-4F72-9F62-CAD04018C18E";
const NEW = "1ED3F665-D5F8-4A0F-874B-7621DAC59829";
const TYPE = "com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro";
const RUNTIME = "com.apple.CoreSimulator.SimRuntime.iOS-26-4";
const APP = "com.example.studio";

function project(simulator, folder = "studio-mobile") {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "device-r26-own-")));
  made.push(root);
  const at = path.join(root, folder);
  mkdirSync(path.join(at, "design-canvas"), { recursive: true });
  const settings = simulator === undefined ? {} : { simulator };
  writeFileSync(path.join(at, "design-canvas", "settings.json"), `${JSON.stringify(settings, null, 2)}\n`);
  return { root: at, canvasDir: path.join(at, "design-canvas") };
}
const settingsOf = (canvasDir) => JSON.parse(readFileSync(path.join(canvasDir, "settings.json"), "utf8"));

/** A stand-in simulator layer: `phones` as simctl lists them, which of them have the app, and every simctl call kept. */
function simctl({ phones, installedOn = [SHARED] }) {
  const calls = [];
  const list = () => ({ devices: { [RUNTIME]: phones.map((one) => ({ udid: one.id, name: one.name, state: one.booted ? "Booted" : "Shutdown", deviceTypeIdentifier: one.type ?? TYPE, isAvailable: true })) } });
  return {
    platform: "ios",
    calls,
    async simctl(args) {
      calls.push(args.join(" "));
      const [verb] = args;
      if (verb === "list" && args[1] === "devices") return { ok: true, stdout: JSON.stringify(list()) };
      if (verb === "list" && args[1] === "devicetypes") return { ok: true, stdout: JSON.stringify({ devicetypes: [{ identifier: TYPE, name: "iPhone 17 Pro" }] }) };
      if (verb === "get_app_container") return installedOn.includes(args[1]) ? { ok: true, stdout: `/Sim/${args[1]}/Studio.app\n` } : { ok: false, stdout: "", stderr: "No such file" };
      if (verb === "create") {
        phones.push({ id: NEW, name: args[1], booted: false, type: args[2] });
        return { ok: true, stdout: `${NEW}\n` };
      }
      if (verb === "boot") {
        const phone = phones.find((one) => one.id === args[1]);
        if (phone) phone.booted = true;
        return { ok: true, stdout: "" };
      }
      return { ok: true, stdout: "" };
    },
  };
}

test("a run whose settings ask for its own simulator makes it, once, and records it", async () => {
  const { root, canvasDir } = project({ driver: "rn-probe", bundleId: APP, metroPort: 8112, own: true });
  const phones = [{ id: SHARED, name: "iPhone 17 Pro", booted: true }];
  const device = simctl({ phones });
  const lines = [];
  const settings = { simulator: { driver: "rn-probe", bundleId: APP, device: "booted" } };
  const first = await ensureOwnSimulator({ root, canvasDir, settings, device, appIds: [APP], log: (line) => lines.push(line) });
  assert.equal(first.ok, true);
  assert.equal(first.made, true);
  assert.equal(first.id, NEW);
  assert.equal(first.name, "Design Canvas iPhone 17 Pro studio-mobile");
  assert.equal(first.settings.simulator.device, NEW);
  assert.deepEqual(settingsOf(canvasDir), { simulator: { driver: "rn-probe", bundleId: APP, metroPort: 8112, own: true, device: NEW } }, "every other key kept");
  assert.deepEqual(
    device.calls.filter((one) => !one.startsWith("list")),
    [`get_app_container ${SHARED} ${APP} app`, `create Design Canvas iPhone 17 Pro studio-mobile ${TYPE} ${RUNTIME}`, `boot ${NEW}`, `bootstatus ${NEW} -b`, `install ${NEW} /Sim/${SHARED}/Studio.app`],
  );
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^made this project's own simulator, Design Canvas iPhone 17 Pro studio-mobile \(1ED3F665-D5F8-4A0F-874B-7621DAC59829\), copied from iPhone 17 Pro with com\.example\.studio, started without a window/);
  assert.ok(!device.calls.some((one) => /DeviceHub|open /.test(one)), "no window is opened");

  /* The next run reads the recorded phone and makes nothing. */
  const again = simctl({ phones });
  const next = await ensureOwnSimulator({ root, canvasDir, settings: { simulator: { ...settings.simulator, device: NEW } }, device: again, appIds: [APP] });
  assert.deepEqual(next, { ok: true, skipped: true });
  assert.deepEqual(again.calls, []);
});

test("a simulator of the project's name made earlier is taken again, started when it is not running", async () => {
  const { root, canvasDir } = project({ driver: "rn-probe", bundleId: APP, own: true });
  const phones = [
    { id: SHARED, name: "iPhone 17 Pro", booted: true },
    { id: NEW, name: ownName("iPhone 17 Pro", root), booted: false },
  ];
  const device = simctl({ phones });
  const done = await ensureOwnSimulator({ root, canvasDir, settings: { simulator: { device: "booted" } }, device, appIds: [APP] });
  assert.equal(done.made, false);
  assert.equal(done.id, NEW);
  assert.ok(!device.calls.some((one) => one.startsWith("create")));
  assert.ok(device.calls.includes(`boot ${NEW}`));
  assert.equal(settingsOf(canvasDir).simulator.device, NEW);
});

test("never made unless the settings ask for it, nor when the settings or the run name a phone, nor on Android", () => {
  const ios = { platform: "ios" };
  const unasked = project({ driver: "rn-probe" });
  assert.equal(wantsOwn({ canvasDir: unasked.canvasDir, settings: { simulator: { device: "booted" } }, device: ios }), false, "the default is the phone in use");
  const off = project({ driver: "rn-probe", own: false });
  assert.equal(wantsOwn({ canvasDir: off.canvasDir, settings: { simulator: { device: "booted" } }, device: ios }), false);
  const named = project({ driver: "rn-probe", own: true, device: SHARED });
  assert.equal(wantsOwn({ canvasDir: named.canvasDir, settings: { simulator: { device: SHARED } }, device: ios }), false);
  const sized = project({ driver: "rn-probe", own: true, devices: { phone: SHARED } });
  assert.equal(wantsOwn({ canvasDir: sized.canvasDir, settings: { simulator: { device: "booted", devices: { phone: SHARED } } }, device: ios }), false);
  const plain = project({ driver: "rn-probe", own: true });
  assert.equal(wantsOwn({ canvasDir: plain.canvasDir, settings: { simulator: { device: SHARED } }, device: ios }), false, "--device names one for this run");
  assert.equal(wantsOwn({ canvasDir: plain.canvasDir, settings: { simulator: { device: "booted" } }, device: ios }), true);
  assert.equal(wantsOwn({ canvasDir: plain.canvasDir, settings: { simulator: { device: "booted" } }, device: { platform: "android" } }), false);
  const none = project(undefined);
  assert.equal(wantsOwn({ canvasDir: none.canvasDir, settings: {}, device: ios }), false);
});

test("no running iPhone has the app: one line why, and the run goes on with the phone it used before", async () => {
  const { root, canvasDir } = project({ driver: "rn-probe", bundleId: APP, own: true });
  const device = simctl({ phones: [{ id: SHARED, name: "iPhone 17 Pro", booted: true }], installedOn: [] });
  const said = await ownOrShared({ root, canvasDir, settings: { simulator: { device: "booted", bundleId: APP } }, device, appIds: [APP] });
  assert.equal(said.settings, null);
  assert.match(said.line, /^this project's own simulator cannot be made: it is copied from a running iPhone simulator with com\.example\.studio installed, and iPhone 17 Pro lacks com\.example\.studio\./);
  assert.match(said.line, /this run uses the simulator the settings would have picked before$/);
  assert.ok(!device.calls.some((one) => one.startsWith("create")));
  assert.equal(settingsOf(canvasDir).simulator.device, undefined);
});

test("the apps the own simulator needs: the project's app and every other phone app beside it", async () => {
  assert.deepEqual(await ownAppIds({ root: "/nowhere", settings: { simulator: { bundleId: APP }, phoneApps: { original: { simulator: { bundleId: "com.example.original" } } } }, platform: "ios" }), [APP, "com.example.original"]);
});

/* ------------------------------------------------------------------ one line per device */

async function serving() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "device-r26-line-")));
  made.push(root);
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  writeFileSync(
    path.join(root, "design-canvas", "project", "flows.ts"),
    'export const CANVASES = { main: { title: "T", note: "n", viewport: { w: 402, h: 874 }, flows: [{ id: "a", title: "A", screens: [{ id: "home", label: "Home", route: "/" }], edges: [] }] } };\n',
  );
  writeFileSync(path.join(root, "design-canvas", "settings.json"), "{}");
  const { canvasApp, listenAnyPort } = await import(pathToFileURL(path.join(TOOL, "server", "app.mjs")).href);
  const app = await canvasApp({ projectRoot: root });
  const { port, close } = await listenAnyPort(app.handle, app.upgrade);
  return {
    port,
    stop: async () => {
      app.stop();
      await close();
    },
  };
}

/** An app on a phone: says hello naming `device`, answers each command with its own name, reconnects never. */
function appOn(port, name, device) {
  const socket = new WebSocket(`ws://localhost:${port}/api/design-canvas/app-channel`);
  const state = { socket, closed: false };
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    socket.send(JSON.stringify({ id: message.id, reply: { from: name } }));
  });
  socket.addEventListener("close", () => {
    state.closed = true;
  });
  return new Promise((done) => {
    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({ type: "hello", app: "design-canvas", ...(device ? { device } : {}) }));
      done(state);
    });
  });
}
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

test("the channel: the same app on another simulator neither answers this phone's commands nor closes its line", async () => {
  const server = await serving();
  const url = `http://127.0.0.1:${server.port}`;
  try {
    const ours = await appOn(server.port, "ours", NEW);
    await pause(100);
    const theirs = await appOn(server.port, "theirs", SHARED);
    await pause(100);
    assert.equal(ours.closed, false, "a hello from another device leaves this device's line open");

    const here = channelClient({ url, device: NEW });
    assert.deepEqual(await here.send("tree", {}), { ok: true, reply: { from: "ours" } });
    assert.equal((await here.waitForHello({ timeoutMs: 0 })).hello.device, NEW);
    /* A tool that names no device talks to the latest, as before. */
    assert.deepEqual(await channelClient({ url }).send("tree", {}), { ok: true, reply: { from: "theirs" } });

    /* This phone's app reloads: its earlier line closes, the other phone's stays. */
    const reloaded = await appOn(server.port, "ours again", NEW);
    await pause(150);
    assert.equal(ours.closed, true);
    assert.equal(theirs.closed, false);
    assert.deepEqual(await here.send("tree", {}), { ok: true, reply: { from: "ours again" } });

    /* No app on the phone named: none answers in its place, unless an app names no device at all. */
    const elsewhere = channelClient({ url, device: "FFFFFFFF-0000-0000-0000-000000000000" });
    assert.equal((await elsewhere.send("tree", {})).code, "none");
    const unnamed = await appOn(server.port, "unnamed", null);
    await pause(100);
    assert.deepEqual(await elsewhere.send("tree", {}), { ok: true, reply: { from: "unnamed" } });
    for (const one of [reloaded, theirs, unnamed]) one.socket.close();
  } finally {
    await server.stop();
  }
});

test("the rn-probe driver names the photographed phone on every command and wait", async () => {
  const seen = [];
  const line = {
    async send(command, params, options = {}) {
      seen.push({ command, device: options.device ?? null });
      return { ok: true, reply: { ok: true, route: "/orders", known: true } };
    },
    async waitForHello(options = {}) {
      seen.push({ command: "wait", device: options.device ?? null });
      return { connected: true, hello: { type: "hello", app: "design-canvas", platform: "ios", device: NEW }, generation: 1 };
    },
  };
  const driver = createProbeDriver({ channel: line, device: { platform: "ios", label: "the iOS Simulator", id: NEW }, settings: {}, startServer: null, staleCheck: async () => null });
  assert.equal((await driver.open({ address: "/orders" })).ok, true);
  await driver.idle({ ms: 10 });
  assert.ok(seen.length > 3);
  assert.deepEqual([...new Set(seen.map((one) => one.device))], [NEW]);
});
