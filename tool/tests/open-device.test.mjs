/**
 * Open on a phone or tablet canvas (section 1.7 of the platform plan): the viewer's Open button links to the frame by its id
 * (`<route>?design-canvas-open=<canvas>~<frame>`, the web's own address), the canvas server answers it with the Open page, and the
 * page's press opens that exact frame on the device: the device picked or started, the app driver opening the frame's address with
 * its data rules, the frame's steps pressed, the device's window brought forward. A fake device and the fake driver stand in; no
 * simulator or emulator starts.
 *
 *   node --test tool/tests/open-device.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const APP = pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href;
const scratch = mkdtempSync(path.join(tmpdir(), "canvas-open-device-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const esbuild = (() => {
  try {
    return createRequire(path.join(SKILL, "package.json"))("esbuild");
  } catch {
    return null;
  }
})();

const OPEN_PARAM = "design-canvas-open";

/* Two frames on one route: the screen as it opens, and the same screen with its Filter sheet pressed open. A third pins a state. */
const SHOP = {
  title: "Shop",
  note: "n",
  viewport: { w: 402, h: 874 },
  flows: [
    {
      id: "browse",
      title: "Browse",
      screens: [
        { id: "home", label: "Home", route: "/" },
        { id: "home-filter", label: "Home with the filter open", route: "/", steps: [{ click: "Filter" }], network: [{ hold: "query Products" }] },
        { id: "orders-empty", label: "No orders yet", route: "/orders", state: "empty" },
      ],
      edges: [],
    },
  ],
};

/** A project: its package.json (none when null), settings and declaration. */
function project(name, { pkg = null, settings = {}, canvases = { shop: SHOP } } = {}) {
  const root = path.join(scratch, name);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "project", "flows.ts"), `export const CANVASES = ${JSON.stringify(canvases)};\n`);
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify(settings));
  if (pkg) writeFileSync(path.join(root, "package.json"), JSON.stringify(pkg));
  return realpathSync(root);
}

const node = (id, role, label, { tag = null, surface = null } = {}) => ({
  id, tag, role, label, value: null, hint: null, box: { x: 16, y: 60, w: 120, h: 40 }, actions: role === "button" ? ["tap"] : [], enabled: true, selected: false, focused: false, surface,
});
const HOME = { route: "/", surfaces: [], nodes: [node("h", "heading", "Products"), node("f", "button", "Filter")] };
const FILTER = { route: "/", surfaces: [{ role: "sheet", title: "Filter" }], nodes: [...HOME.nodes, node("a", "button", "Apply", { surface: 0 })] };

/** The device layer's stand-in: one phone, each call kept. */
function fakeDevice({ booted = true, kind = "ios", shown = [] } = {}) {
  const calls = [];
  const phone = { id: kind === "android" ? "emulator-5554" : "PHONE-1", name: kind === "android" ? "canvas-phone" : "iPhone 17 Pro", booted };
  const device = {
    platform: kind,
    label: kind === "android" ? "the Android emulator" : "the iOS Simulator",
    calls,
    async pick(wanted) {
      calls.push(["pick", wanted ?? null]);
      return { ok: true, device: { ...phone }, devices: [{ ...phone }] };
    },
    async shown() {
      calls.push(["shown"]);
      return shown;
    },
    async boot(id) {
      calls.push(["boot", id]);
      phone.booted = true;
      return { ok: true, started: true, device: { ...phone } };
    },
    at(id) {
      calls.push(["at", id]);
      return device;
    },
    async window(id) {
      calls.push(["window", id]);
      return { ok: true };
    },
    async front() {
      calls.push(["front"]);
      return { ok: true };
    },
    async openLink(url, appId) {
      calls.push(["openLink", url, appId ?? null]);
      return { ok: true };
    },
  };
  return device;
}

/** The canvas server's handler with the device and the driver standing in, and what each was asked. */
async function canvas(root, { device = fakeDevice(), driverOptions = {} } = {}) {
  const { canvasApp } = await import(APP);
  const drivers = [];
  const asked = { deviceFor: [], openDriver: [], openInSimulator: [] };
  const deviceTools = {
    deviceFor: (settings, platform) => {
      asked.deviceFor.push(platform);
      return device;
    },
    openDriver: async (ctx) => {
      asked.openDriver.push({ platform: ctx.platform, root: ctx.root, hasDevice: Boolean(ctx.device) });
      const driver = createFakeDriver({ states: { home: HOME, filter: FILTER }, routes: { "/": "home", "/orders": "home" }, on: [{ in: "home", node: "Filter", action: "tap", go: "filter" }], ...driverOptions });
      drivers.push(driver);
      return driver;
    },
    openInSimulator: async (args) => {
      asked.openInSimulator.push(args);
      return { ok: true, started: false, device: "iPhone 17 Pro", devices: ["iPhone 17 Pro"] };
    },
    simulatorIcon: async () => null,
    clock: fakeClock(),
  };
  const app = await canvasApp({ projectRoot: root, deviceTools });
  const get = (address, headers = {}) => app.answer(new Request(`http://localhost:4100${address}`, { headers: { host: "localhost:4100", ...headers } }));
  const press = (to) =>
    app.answer(new Request(`http://localhost:4100/api/design-canvas/open-in-simulator?to=${encodeURIComponent(to)}`, { method: "POST", headers: { host: "localhost:4100", origin: "http://localhost:4100" } }));
  const boot = async () => (await get("/api/design-canvas/declaration")).json();
  return { app, get, press, boot, device, drivers, asked };
}

/** Keeps the server's one log line per press out of the test's output, and hands them over. */
async function quietly(work) {
  const lines = [];
  const log = console.log;
  console.log = (...args) => lines.push(args.join(" "));
  try {
    return { result: await work(), lines };
  } finally {
    console.log = log;
  }
}

test("two frames on the same route open each in its own state, by the frame's id", async () => {
  const root = project("ios-two-frames", { settings: { platform: "ios", simulator: { driver: "xcuitest", app: "com.example.shop" } } });
  const one = await canvas(root);
  try {
    assert.equal((await one.boot()).device, true, "the page learns this is a device canvas, so its Open buttons link by frame id");
    for (const [id, label] of [["home", "Home"], ["home-filter", "Home with the filter open"]]) {
      const page = await one.get(`/?${OPEN_PARAM}=shop~${id}`);
      assert.equal(page.status, 200, `the Open page answers for ${id}`);
      const html = await page.text();
      assert.match(html, new RegExp(`<title>${label} in the iOS Simulator</title>`));
      assert.match(html, /Opening in the iOS Simulator/);
      assert.ok(html.includes(encodeURIComponent(`/?${OPEN_PARAM}=shop~${id}`)) || html.includes(`${OPEN_PARAM}=shop~${id}`), "its press names the frame");
    }

    const { result: plain } = await quietly(() => one.press(`/?${OPEN_PARAM}=shop~home`));
    assert.equal(plain.status, 200);
    assert.deepEqual(await plain.json(), { ok: true, started: false, device: "iPhone 17 Pro", devices: ["iPhone 17 Pro"] });
    const first = one.drivers[0].calls;
    assert.deepEqual(first.filter((call) => call.op === "open").map((call) => [call.address, call.fresh]), [["/", true]]);
    assert.equal(first.filter((call) => call.op === "act").length, 0, "a frame with no steps is only opened");

    /* An older page's press by the route alone opens that route with nothing pressed, as before. */
    const { result: byRoute } = await quietly(() => one.press("/"));
    assert.equal((await byRoute.json()).ok, true);
    assert.equal(one.drivers[1].calls.filter((call) => call.op === "act").length, 0);
    one.drivers.splice(1, 1);

    const { result: pressed, lines } = await quietly(() => one.press(`/?${OPEN_PARAM}=shop~home-filter`));
    assert.equal((await pressed.json()).ok, true);
    const second = one.drivers[1].calls;
    const opened = second.find((call) => call.op === "open");
    assert.equal(opened.address, "/");
    assert.deepEqual(opened.network, [{ hold: "query Products" }], "the frame's data rules go with it");
    assert.ok(opened.press, "each press is its own, so a second Open starts fresh");
    assert.deepEqual(second.filter((call) => call.op === "act").map((call) => [call.node.label, call.action]), [["Filter", "tap"]], "its steps are pressed on the device");
    assert.ok(second.some((call) => call.op === "close"), "the driver is let go after the press");
    assert.deepEqual(one.asked.openDriver.at(-1), { platform: "ios", root, hasDevice: true });
    assert.deepEqual(one.device.calls.filter(([what]) => what === "window" || what === "front"), Array(3).fill([["window", "PHONE-1"], ["front"]]).flat(), "the phone's window comes forward on every press");
    assert.match(lines[0], /^open "\/\?design-canvas-open=shop~home-filter": sent to iPhone 17 Pro$/);
  } finally {
    one.app.stop();
  }
});

test("a phone that is off is started first, and a step the app cannot do says why", async () => {
  const root = project("ios-cold", { settings: { platform: "ios", simulator: { driver: "xcuitest" } } });
  const device = fakeDevice({ booted: false });
  const one = await canvas(root, { device, driverOptions: { on: [] } });
  try {
    const { result } = await quietly(() => one.press(`/?${OPEN_PARAM}=shop~home`));
    const said = await result.json();
    assert.equal(said.ok, true);
    assert.equal(said.started, true);
    assert.ok(device.calls.some(([what]) => what === "boot"), "the phone is started for Open");

    const missing = await canvas(root, { device: fakeDevice(), driverOptions: { states: { home: { route: "/", surfaces: [], nodes: [node("h", "heading", "Products")] } } } });
    try {
      const { result: noButton } = await quietly(() => missing.press(`/?${OPEN_PARAM}=shop~home-filter`));
      const answer = await noButton.json();
      assert.equal(answer.ok, false);
      assert.match(answer.why, /Filter/, "the step that failed is named");
    } finally {
      missing.app.stop();
    }
  } finally {
    one.app.stop();
  }
});

test("an address that is no frame of the canvas is refused, by id or by route", async () => {
  const root = project("ios-unknown", { settings: { platform: "ios", simulator: { driver: "xcuitest" } } });
  const one = await canvas(root);
  try {
    assert.equal((await one.get(`/?${OPEN_PARAM}=shop~nowhere`)).status, 404);
    assert.equal((await one.get(`/?${OPEN_PARAM}=other~home`)).status, 404);
    assert.equal((await one.get("/somewhere")).status, 404);
    const { result, lines } = await quietly(() => one.press(`/?${OPEN_PARAM}=shop~nowhere`));
    assert.equal(result.status, 404);
    assert.match(lines[0], /not opened, that address is not a frame of this canvas/);
    assert.equal(one.drivers.length, 0, "nothing is opened");
    /* The canvas's own front door is still its own. */
    const front = await one.get("/");
    assert.equal(front.status, 302);
    assert.equal(front.headers.get("location"), "/design-canvas");
  } finally {
    one.app.stop();
  }
});

test("a React Native frame with a pinned state now opens: by its id, and by its route with the state", async () => {
  const root = project("rn-pinned", { pkg: { dependencies: { expo: "56.0.0", "react-native": "0.85.0", "expo-router": "6.0.0" } }, settings: { simulator: { linkBase: "exp://127.0.0.1:8081/--" } } });
  const one = await canvas(root);
  try {
    assert.equal((await one.boot()).device, true);
    const byId = await one.get(`/orders?canvas=empty&${OPEN_PARAM}=shop~orders-empty`);
    assert.equal(byId.status, 200);
    assert.match(await byId.text(), /<title>No orders yet in the iOS Simulator<\/title>/);
    /* The address the old button sent, the route with its state: once "Not a frame of this canvas". */
    const byRoute = await one.get("/orders?canvas=empty");
    assert.equal(byRoute.status, 200);

    const { result } = await quietly(() => one.press(`/orders?canvas=empty&${OPEN_PARAM}=shop~orders-empty`));
    assert.equal((await result.json()).ok, true);
    const { result: old } = await quietly(() => one.press("/orders?canvas=empty"));
    assert.equal((await old.json()).ok, true, "the old press by route and state still opens");
    /* Today's deep link, through today's simulator Open: the state rides along, and each press is its own. */
    /* The bare route, as today's button sent it, opens the bare route, as it always did. */
    const { result: bare } = await quietly(() => one.press("/orders"));
    assert.equal((await bare.json()).ok, true);
    const links = one.asked.openInSimulator.map((args) => args.link);
    assert.equal(links.length, 3);
    for (const link of links.slice(0, 2)) assert.match(link, /^exp:\/\/127\.0\.0\.1:8081\/--\/orders\?canvas=empty&canvasOpen=\d+$/);
    assert.match(links[2], /^exp:\/\/127\.0\.0\.1:8081\/--\/orders\?canvasOpen=\d+$/);
    assert.deepEqual(one.asked.openInSimulator[0].sim, { linkBase: "exp://127.0.0.1:8081/--", device: "booted" });
    assert.equal(one.drivers.length, 0, "a React Native app with no probe keeps the deep link");
  } finally {
    one.app.stop();
  }
});

test("a device canvas opens on the device even when the app also runs on the web (appUrl set)", async () => {
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<html><head></head><body>the web build</body></html>");
  });
  await new Promise((done) => upstream.listen(0, "127.0.0.1", done));
  const root = project("rn-with-web", {
    pkg: { dependencies: { expo: "56.0.0", "react-native": "0.85.0", "expo-router": "6.0.0" } },
    settings: { appUrl: `http://localhost:${upstream.address().port}`, simulator: { linkBase: "exp://127.0.0.1:8081/--" } },
  });
  const one = await canvas(root);
  try {
    assert.equal((await one.boot()).device, true);
    const page = await one.get(`/?${OPEN_PARAM}=shop~home`, { "sec-fetch-mode": "navigate" });
    const html = await page.text();
    assert.match(html, /Opening in the iOS Simulator/, "the Open page, not the web build");
    assert.doesNotMatch(html, /the web build/);
    const { result } = await quietly(() => one.press(`/?${OPEN_PARAM}=shop~home`));
    assert.equal((await result.json()).ok, true);
    assert.match(one.asked.openInSimulator[0].link, /^exp:\/\/127\.0\.0\.1:8081\/--\/\?canvasOpen=\d+$/);
    /* An address that is no frame still reaches the app, as before. */
    assert.match(await (await one.get("/assets/logo.svg")).text(), /the web build/);
  } finally {
    one.app.stop();
    upstream.close();
  }
});

test("an Android canvas's Open page names the emulator, and the driver opens the frame there", async () => {
  const root = project("android", { settings: { platform: "android", emulator: { driver: "uiautomator", app: "com.example.shop" } } });
  const device = fakeDevice({ kind: "android" });
  const one = await canvas(root, { device });
  try {
    const html = await (await one.get(`/?${OPEN_PARAM}=shop~home`)).text();
    assert.match(html, /<title>Home in the Android emulator<\/title>/);
    assert.match(html, /Opening in the Android emulator/);
    assert.doesNotMatch(html.replaceAll("/api/design-canvas/open-in-simulator", ""), /Simulator/i, "no word of the iOS Simulator is left on the page");
    const { result } = await quietly(() => one.press(`/?${OPEN_PARAM}=shop~home`));
    assert.equal((await result.json()).ok, true);
    assert.deepEqual(one.asked.deviceFor, ["android"]);
    assert.equal(one.drivers[0].calls.find((call) => call.op === "open").address, "/");
  } finally {
    one.app.stop();
  }
});

test("a web canvas is unchanged: no device flag, and its frames go on to the app with their replay", async () => {
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<html><head></head><body>web page</body></html>");
  });
  await new Promise((done) => upstream.listen(0, "127.0.0.1", done));
  const root = project("web-next", { pkg: { dependencies: { next: "15.0.0", react: "19.0.0" } }, settings: { appUrl: `http://localhost:${upstream.address().port}` } });
  const one = await canvas(root);
  try {
    const boot = await one.boot();
    assert.equal("device" in boot, false, "the page's data is what it was: no new field for a web canvas");
    const opened = await (await one.get(`/?${OPEN_PARAM}=shop~home`, { "sec-fetch-mode": "navigate" })).text();
    assert.match(opened, /web page/);
    assert.match(opened, /__designCanvasOpen/, "the web replay, as before");
    assert.equal(one.asked.deviceFor.length + one.asked.openDriver.length + one.asked.openInSimulator.length, 0, "no device is touched");
  } finally {
    one.app.stop();
    upstream.close();
  }
});

test("the viewer's Open link for a device frame is the address the server resolves", { skip: esbuild ? false : "run npm install at the skill root first" }, async () => {
  const out = path.join(scratch, "types.mjs");
  await esbuild.build({ entryPoints: [path.join(SKILL, "core", "types.ts")], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "silent" });
  const types = await import(`${pathToFileURL(out).href}?at=${Date.now()}`);
  globalThis.window = { location: { pathname: "/design-canvas/shop" } };
  try {
    types.setAppBase(null);
    types.setOpenThrough(true);
    const root = project("viewer-link", { settings: { platform: "ios", simulator: { driver: "xcuitest" } } });
    const one = await canvas(root);
    try {
      for (const screen of SHOP.flows[0].screens) {
        const href = types.openHref(screen);
        assert.match(href, new RegExp(`[?&]${OPEN_PARAM}=shop~${screen.id}$`));
        const page = await one.get(href);
        assert.equal(page.status, 200, `${href} is a frame of this canvas`);
        assert.match(await page.text(), new RegExp(`<title>${screen.label} in the iOS Simulator</title>`));
      }
    } finally {
      one.app.stop();
    }
  } finally {
    delete globalThis.window;
  }
});
