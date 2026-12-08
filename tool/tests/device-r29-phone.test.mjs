/**
 * The simulator a device run uses (device/own-simulator.mjs): no copy of the phone is made unless design-canvas/settings.json
 * asks for one (`"simulator": { "own": true }`), and a phone shut down under a run by something outside it is said in one line,
 * started again, and the explorer or the capture goes on from the page or frame it was on; a phone that does not start again
 * ends the run in one line.
 *
 * No simulator starts: a stand-in phone whose `list` and `simctl` are scripted, the fake app driver over it.
 *
 *   node --test tool/tests/device-r29-phone.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { captureDevice } from "../capture-device.mjs";
import { ensureOwnSimulator, isPhoneDown, ownOrShared, phoneWatch, PHONE_BACK_MS } from "../device/own-simulator.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { exploreDevice } from "../explore-device.mjs";
import { readSettingsSafe } from "../project-settings.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const PHONE = "6DE4CBFA-A539-4F72-9F62-CAD04018C18E";
const NEW = "1ED3F665-D5F8-4A0F-874B-7621DAC59829";
const TYPE = "com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro";
const RUNTIME = "com.apple.CoreSimulator.SimRuntime.iOS-26-4";
const APP = "com.example.studio";
const SHUT_LINE = /was shut down by something outside this run/;

function folder(prefix) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  made.push(root);
  return root;
}
function project(simulator, { flows = null } = {}) {
  const root = path.join(folder("device-r29-"), "studio-mobile");
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), `${JSON.stringify({ simulator }, null, 2)}\n`);
  if (flows) writeFileSync(path.join(root, "design-canvas", "project", "flows.ts"), flows);
  return { root, canvasDir: path.join(root, "design-canvas") };
}
const settingsOf = (canvasDir) => JSON.parse(readFileSync(path.join(canvasDir, "settings.json"), "utf8"));

/**
 * A stand-in iOS Simulator: one phone, booted, with the app; `simctl` kept call by call. A `boot` starts the phone again only
 * when `bootWorks`. `create` adds a phone, as the own simulator's first run asks.
 */
function standIn({ bootWorks = true } = {}) {
  const phones = [{ id: PHONE, name: "iPhone 17 Pro", state: "Booted" }];
  const calls = [];
  const png = (tag) => {
    const head = Buffer.alloc(24);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
    head.writeUInt32BE(13, 8);
    head.write("IHDR", 12, "ascii");
    head.writeUInt32BE(1206, 16);
    head.writeUInt32BE(2622, 20);
    return Buffer.concat([head, Buffer.from(tag)]);
  };
  return {
    platform: "ios",
    label: "the iOS Simulator",
    calls,
    phones,
    get state() {
      return phones[0].state;
    },
    shutDown() {
      phones[0].state = "Shutdown";
    },
    async list() {
      return { ok: true, devices: phones.map((one) => ({ ...one, booted: one.state === "Booted", kind: "phone", os: "iOS 26.4", type: TYPE })) };
    },
    async simctl(args) {
      calls.push(args.join(" "));
      const [verb] = args;
      if (verb === "list" && args[1] === "devices")
        return { ok: true, stdout: JSON.stringify({ devices: { [RUNTIME]: phones.map((one) => ({ udid: one.id, name: one.name, state: one.state, deviceTypeIdentifier: TYPE, isAvailable: true })) } }) };
      if (verb === "list" && args[1] === "devicetypes") return { ok: true, stdout: JSON.stringify({ devicetypes: [{ identifier: TYPE, name: "iPhone 17 Pro" }] }) };
      if (verb === "get_app_container") return args[1] === PHONE ? { ok: true, stdout: `/Sim/${PHONE}/Studio.app\n` } : { ok: false, stdout: "" };
      if (verb === "create") {
        phones.push({ id: NEW, name: args[1], state: "Shutdown" });
        return { ok: true, stdout: `${NEW}\n` };
      }
      if (verb === "boot") {
        const phone = phones.find((one) => one.id === args[1]);
        if (phone && bootWorks) phone.state = "Booted";
        return { ok: bootWorks, stdout: "" };
      }
      return { ok: true, stdout: "" };
    },
    async ready() {
      return { ok: true, device: { id: PHONE, name: "iPhone 17 Pro", booted: true } };
    },
    async quietStatusBar() {
      calls.push("quietStatusBar");
      return { ok: true };
    },
    async restoreStatusBar() {
      return { ok: true };
    },
    async scale() {
      return { ok: true, scale: 3 };
    },
    async screenshot(file) {
      if (phones[0].state !== "Booted") return { ok: false, why: "the simulator is not booted" };
      writeFileSync(file, png("a"));
      return { ok: true, file, w: 1206, h: 2622 };
    },
  };
}

/**
 * The app on the stand-in phone: the fake driver, failing (or hanging, as a real connection does) on every call while the phone
 * is shut down. `shutWhen(method, args)` shuts the phone down before the call it returns true for, once.
 */
function appOn(phone, driver, { shutWhen, hang = false }) {
  let shut = false;
  return new Proxy(driver, {
    get(target, key) {
      const value = Reflect.get(target, key, target);
      if (typeof value !== "function" || key === "prepare" || key === "close") return value;
      return async (...args) => {
        if (!shut && shutWhen(key, args)) {
          shut = true;
          phone.shutDown();
        }
        if (phone.state !== "Booted") {
          if (hang) return new Promise(() => {});
          throw new Error("the app stopped answering");
        }
        return value.apply(target, args);
      };
    },
  });
}

const watchOf = (phone, lines) =>
  phoneWatch({ device: phone, phone: { id: PHONE, name: "iPhone 17 Pro", booted: true }, log: (line) => lines.push(line), clock: fakeClock(), askAfterMs: 10, askEveryMs: 10, pollMs: 2_000 });

/* ------------------------------------------------------------------ a copy only when asked */

test("no copy of the phone without the setting: nothing is listed, made or recorded", async () => {
  const { root, canvasDir } = project({ driver: "rn-probe", bundleId: APP });
  const phone = standIn();
  const settings = { simulator: { driver: "rn-probe", bundleId: APP, device: "booted" } };
  assert.deepEqual(await ensureOwnSimulator({ root, canvasDir, settings, device: phone, appIds: [APP] }), { ok: true, skipped: true });
  assert.deepEqual(await ownOrShared({ root, canvasDir, settings, device: phone, appIds: [APP] }), { settings: null, line: null });
  assert.deepEqual(phone.calls, [], "simctl is never asked");
  assert.equal(phone.phones.length, 1);
  assert.deepEqual(settingsOf(canvasDir), { simulator: { driver: "rn-probe", bundleId: APP } });
});

test("a copy with the setting: made once, said in one line, its UDID recorded beside the setting", async () => {
  const { root, canvasDir } = project({ driver: "rn-probe", bundleId: APP, own: true });
  const phone = standIn();
  const lines = [];
  const settings = { simulator: { driver: "rn-probe", bundleId: APP, own: true, device: "booted" } };
  const done = await ensureOwnSimulator({ root, canvasDir, settings, device: phone, appIds: [APP], log: (line) => lines.push(line) });
  assert.equal(done.made, true);
  assert.equal(done.id, NEW);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^made this project's own simulator, Design Canvas iPhone 17 Pro studio-mobile/);
  assert.deepEqual(settingsOf(canvasDir).simulator, { driver: "rn-probe", bundleId: APP, own: true, device: NEW });
  assert.ok(phone.calls.some((one) => one.startsWith("create ")));
});

test("the settings accept simulator.own as true or false, and refuse anything else in one line", () => {
  const asked = project({ driver: "rn-probe", bundleId: APP, own: true });
  assert.equal(readSettingsSafe(asked.canvasDir).settings.simulator.own, true);
  const plain = project({ driver: "rn-probe", bundleId: APP });
  assert.equal(readSettingsSafe(plain.canvasDir).settings.simulator.own, undefined);
  const wrong = project({ driver: "rn-probe", bundleId: APP, own: "yes" });
  assert.match(readSettingsSafe(wrong.canvasDir).error, /simulator "own" is true or false/);
});

/* ------------------------------------------------------------------ the watch itself */

test("the watch: a call still running when the phone is shut down ends instead of hanging", async () => {
  const phone = standIn();
  const lines = [];
  const watch = watchOf(phone, lines);
  phone.shutDown();
  const started = Date.now();
  await assert.rejects(
    watch.call(() => new Promise(() => {})),
    (error) => isPhoneDown(error) && error.fatal === true,
  );
  assert.ok(Date.now() - started < 2_000, "ended by the watch, not by a timeout");
  assert.equal(watch.down, true);
  await assert.rejects(watch.call(async () => ({ ok: true })), isPhoneDown, "every later call ends the same way until the phone is back");
  const back = await watch.recover("the page /orders");
  assert.equal(back.ok, true);
  assert.equal(watch.down, false);
  assert.deepEqual(await watch.call(async () => ({ ok: true })), { ok: true });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^the phone iPhone 17 Pro \(6DE4CBFA-A539-4F72-9F62-CAD04018C18E\) was shut down by something outside this run; it is started again \(at most 90 s\), so the run can go on from the page \/orders$/);
  assert.ok(phone.calls.includes(`boot ${PHONE}`) && phone.calls.includes(`bootstatus ${PHONE}`));
});

test("the watch: a phone that is merely slow, or a call that fails on a running phone, is not taken for a shutdown", async () => {
  const phone = standIn();
  const watch = watchOf(phone, []);
  assert.deepEqual(await watch.call(() => new Promise((done) => setTimeout(() => done({ ok: true }), 40))), { ok: true });
  assert.deepEqual(await watch.call(async () => ({ ok: false, why: "no such control" })), { ok: false, why: "no such control" });
  await assert.rejects(
    watch.call(async () => {
      throw new Error("the app's tree is not a tree");
    }),
    (error) => !isPhoneDown(error) && /not a tree/.test(error.message),
  );
  assert.equal(watch.down, false);
});

/* ------------------------------------------------------------------ the explorer */

const node = (id, role, label, y, extra = {}) => ({ id, tag: null, role, label, value: null, hint: null, box: { x: 16, y, w: 120, h: 40 }, actions: ["button"].includes(role) ? ["tap"] : [], enabled: true, selected: false, focused: false, surface: null, ...extra });
const STATES = {
  home: { route: "/", surfaces: [], nodes: [node("h0", "heading", "Home", 60), node("h1", "text", "Welcome back", 110)] },
  orders: { route: "/orders", surfaces: [], nodes: [node("o0", "heading", "Orders", 60), node("o1", "text", "2 open orders", 110), node("o2", "button", "Filter", 160)] },
  filter: {
    route: "/orders",
    surfaces: [{ role: "sheet", title: "Filter" }],
    nodes: [
      node("o0", "heading", "Orders", 60),
      node("o1", "text", "2 open orders", 110),
      node("o2", "button", "Filter", 160),
      node("f0", "heading", "Sort by", 420, { surface: 0 }),
      node("f1", "button", "Done", 780, { surface: 0 }),
    ],
  },
};
const ROUTES = { "/": "home", "/orders": "orders" };
const ON = [
  { in: "orders", node: "Filter", action: "tap", go: "filter" },
  { in: "filter", node: "Done", action: "tap", go: "orders" },
];
const ADAPTER = { platform: "ios", appDir: ".", capabilities: { explorer: "device", abortsWrites: true }, routeFiles: null };
const pressesFilter = (key, args) => key === "act" && args[0]?.node?.label === "Filter";

test("the explorer: the phone shut down mid-page (the app hanging) is said once, started again, and that page explored again", async () => {
  const phone = standIn();
  const lines = [];
  const fake = createFakeDriver({ states: STATES, routes: ROUTES, on: ON, clock: fakeClock() });
  const driver = appOn(phone, fake, { shutWhen: pressesFilter, hang: true });
  const explored = await exploreDevice({ driver, root: "/nowhere", adapter: ADAPTER, settings: {}, routes: ["/", "/orders"], clock: fake.clock, log: (line) => lines.push(line), phone: watchOf(phone, lines) });
  assert.equal(explored.stopped, undefined, lines.join("\n"));
  assert.deepEqual(explored.pages, ["/", "/orders"]);
  const labels = explored.flows.flatMap((flow) => flow.screens.map((one) => one.label));
  assert.ok(labels.includes("Filter"), `the sheet the press was opening is found after the phone is back: ${labels.join(", ")}`);
  assert.equal(lines.filter((line) => SHUT_LINE.test(line)).length, 1);
  assert.match(lines.find((line) => SHUT_LINE.test(line)), /so the run can go on from the page \/orders$/);
  /* The app is prepared again on the phone, and the page reopened on a fresh app. */
  const after = fake.calls.slice(fake.calls.findIndex((one, at) => one.op === "close" && at > 0));
  assert.equal(after[0].op, "close");
  assert.equal(after[1].op, "prepare");
  assert.deepEqual(
    after.filter((one) => one.op === "open").slice(0, 1).map((one) => [one.address, one.fresh]),
    [["/orders", true]],
  );
});

test("the explorer: a phone that does not start again ends the run in one line, with the pages explored before kept", async () => {
  const phone = standIn({ bootWorks: false });
  const lines = [];
  const fake = createFakeDriver({ states: STATES, routes: ROUTES, on: ON, clock: fakeClock() });
  const driver = appOn(phone, fake, { shutWhen: pressesFilter });
  const explored = await exploreDevice({ driver, root: "/nowhere", adapter: ADAPTER, settings: {}, routes: ["/", "/orders"], clock: fake.clock, log: (line) => lines.push(line), phone: watchOf(phone, lines) });
  assert.match(explored.stopped, new RegExp(`did not start again within ${PHONE_BACK_MS / 1000} s, so the run stopped at the page /orders: start it \\(xcrun simctl boot ${PHONE}\\) and run again$`));
  assert.deepEqual(explored.pages, ["/"]);
  assert.equal(lines.filter((line) => line.startsWith("stop ")).length, 1);
});

/* ------------------------------------------------------------------ the capture */

const FLOWS = `export const MAIN = {
  title: "Studio",
  viewport: { w: 402, h: 874 },
  flows: [
    {
      id: "main",
      title: "Main",
      screens: [
        { id: "home", label: "Home", route: "/", expect: ["Welcome back"] },
        { id: "orders", label: "Orders", route: "/orders", expect: ["2 open orders"] },
        { id: "filter", label: "Filter", route: "/orders", steps: [{ click: "Filter" }], expect: ["Sort by"] },
      ],
      edges: [],
    },
  ],
};
`;
const copyPictures = async (from, to, small) => {
  writeFileSync(to, readFileSync(from));
  writeFileSync(small, readFileSync(from));
};
const opensOrders = (key, args) => key === "open" && args[0]?.address === "/orders";

test("the capture: the phone shut down on a frame is said once, started again, and that frame taken again", async () => {
  const { root, canvasDir } = project({ driver: "xcuitest", app: APP, device: PHONE }, { flows: FLOWS });
  const phone = standIn();
  const lines = [];
  const fake = createFakeDriver({ states: STATES, routes: ROUTES, on: ON, clock: fakeClock() });
  const driver = appOn(phone, fake, { shutWhen: opensOrders });
  const result = await captureDevice({
    root,
    canvasDir,
    slug: "main",
    device: phone,
    driver,
    clock: fake.clock,
    log: (line) => lines.push(String(line)),
    writePictures: copyPictures,
    platform: "ios",
    isFlat: () => false,
    phoneWatch: watchOf(phone, lines),
  });
  assert.deepEqual(result.failures, [], lines.join("\n"));
  assert.deepEqual(result.written, ["home", "orders", "filter"]);
  assert.equal(lines.filter((line) => SHUT_LINE.test(line)).length, 1);
  assert.match(lines.find((line) => SHUT_LINE.test(line)), /so the run can go on from the frame orders$/);
  const opens = fake.calls.filter((one) => one.op === "open").map((one) => [one.address, one.fresh]);
  assert.deepEqual(opens, [
    ["/", true],
    ["/orders", true],
    ["/orders", false],
  ]);
  assert.equal(phone.calls.filter((one) => one === "quietStatusBar").length, 2, "the status bar held still again on the phone started again");
});

test("the capture: a phone that does not start again ends the run in one line, the frames left named", async () => {
  const { root, canvasDir } = project({ driver: "xcuitest", app: APP, device: PHONE }, { flows: FLOWS });
  const phone = standIn({ bootWorks: false });
  const lines = [];
  const fake = createFakeDriver({ states: STATES, routes: ROUTES, on: ON, clock: fakeClock() });
  const driver = appOn(phone, fake, { shutWhen: opensOrders, hang: true });
  const result = await captureDevice({
    root,
    canvasDir,
    slug: "main",
    device: phone,
    driver,
    clock: fake.clock,
    log: (line) => lines.push(String(line)),
    writePictures: copyPictures,
    platform: "ios",
    isFlat: () => false,
    phoneWatch: watchOf(phone, lines),
  });
  assert.deepEqual(result.written, ["home"]);
  assert.equal(result.failures.length, 1);
  assert.match(result.failures[0], /^stopped: the phone iPhone 17 Pro \(6DE4CBFA-A539-4F72-9F62-CAD04018C18E\) was shut down by something outside this run and did not start again within 90 s, so the run stopped at the frame orders: start it \(xcrun simctl boot 6DE4CBFA-A539-4F72-9F62-CAD04018C18E\) and run again; the 2 frame\(s\) left \(orders, filter\) were not taken$/);
});
