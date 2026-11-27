/**
 * React Native: the rn-probe driver and the platform's adapter (platform plan, wave 3, R.2).
 *
 * - The app channel (tool/server/app-channel.mjs) waits for an app's hello and counts each one, and tools reach it over HTTP
 *   from the project's port file or server record.
 * - The rn-probe driver (tool/drivers/rn-probe.mjs) steers the app through that channel: one command per driver call, a fresh
 *   app by a reload and the next hello, the app started the way its settings say (Expo Go, a development build, a built app).
 * - The adapter (tool/platforms/react-native.mjs): Expo Router route files, bare React Native routes from the navigation state the
 *   app says hello with, the raw-control table, the install plan (the canvas's part in the root layout, the KIT entry for the
 *   native specimen, a printed to-do where a declared state cannot be pinned), today's option registry, and `prepare` (Metro's
 *   status, then the app's hello).
 *
 * A real canvas server listens; Node's own WebSocket client plays the app; a fake device keeps the calls. No simulator starts.
 *
 *   node --test tool/tests/rn-probe.test.mjs
 */
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const TOOL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKILL = path.dirname(TOOL);
const FIXTURES = path.join(TOOL, "tests", "fixtures", "detect");
const scratch = mkdtempSync(path.join(tmpdir(), "canvas-rn-probe-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const CHANNEL = "/api/design-canvas/app-channel";
const load = (rel) => import(pathToFileURL(path.join(TOOL, rel)).href);

/* ------------------------------------------------------------------ helpers */

const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};

/** A project made of `files` (path to text), with a one-canvas declaration so the canvas server can serve it. */
function project(name, files = {}) {
  const root = path.join(scratch, name);
  rmSync(root, { recursive: true, force: true });
  write(
    root,
    "design-canvas/project/flows.ts",
    'export const CANVASES = { shop: { title: "Shop", note: "n", viewport: { w: 402, h: 874 }, flows: [{ id: "a", title: "A", screens: [{ id: "orders-empty", label: "No orders", route: "/orders", state: "empty" }], edges: [] }] } };\n',
  );
  for (const [rel, text] of Object.entries(files)) write(root, rel, typeof text === "string" ? text : JSON.stringify(text));
  return realpathSync(root);
}

const EXPO_PKG = { name: "shop", private: true, main: "expo-router/entry", dependencies: { expo: "56.0.0", "expo-router": "56.0.0", react: "19.2.0", "react-native": "0.85.0" } };
const BARE_PKG = { name: "RnBare", private: true, dependencies: { react: "19.2.0", "react-native": "0.85.0", "@react-navigation/native": "7.0.0" } };

/** A canvas server listening on a free port, with the channel's socket upgrade. */
async function serving(root) {
  const { canvasApp, listenAnyPort } = await load("server/app.mjs");
  const app = await canvasApp({ projectRoot: root });
  const { port, close } = await listenAnyPort(app.handle, app.upgrade);
  return {
    port,
    app,
    url: `http://127.0.0.1:${port}`,
    stop: async () => {
      app.stop();
      await close();
    },
  };
}

/**
 * The app: a WebSocket client that says hello and answers each command by `handlers[command](params, message)` (the reply), or
 * with `{ error }` when a handler throws. Every message it gets is kept in `seen`, in order, across reconnections. Given the
 * project's `root`, its hello carries the run's token from the project's port file, as the canvas's part in a real app imports it.
 */
async function appClient(port, { root = null, handlers = {}, hello = { app: "shop", platform: "ios", window: { w: 402, h: 874 }, scale: 3, router: "expo-router", route: "/" }, seen = [] } = {}) {
  const token = root ? (await load("server/app-channel.mjs")).readChannelToken(root) : null;
  const socket = new WebSocket(`ws://127.0.0.1:${port}${CHANNEL}`);
  socket.addEventListener("message", async (event) => {
    const message = JSON.parse(String(event.data));
    seen.push(message);
    const handler = handlers[message.command];
    if (!handler) return socket.send(JSON.stringify({ id: message.id, error: `the app has no command "${message.command}"` }));
    try {
      const reply = await handler(message.params ?? {}, message, socket);
      if (reply !== undefined) socket.send(JSON.stringify({ id: message.id, reply }));
    } catch (error) {
      socket.send(JSON.stringify({ id: message.id, error: String(error?.message ?? error) }));
    }
  });
  return new Promise((done, fail) => {
    socket.addEventListener("open", () => {
      if (hello) socket.send(JSON.stringify({ type: "hello", ...hello, ...(token ? { token } : {}) }));
      done({ socket, seen });
    });
    socket.addEventListener("error", () => fail(new Error("the app could not connect")));
  });
}

const until = async (check, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise((done) => setTimeout(done, 20));
  }
  return false;
};

/** The device layer's stand-in: one booted iPhone (or emulator), each call kept; `onCall(name, args)` lets a test react. */
function fakeDevice({ platform = "ios", onCall = () => {} } = {}) {
  const calls = [];
  const record = (name, ...args) => {
    calls.push([name, ...args]);
    onCall(name, args);
    return { ok: true };
  };
  return {
    platform,
    calls,
    openLink: async (url, appId) => record("openLink", url, appId ?? null),
    launch: async (appId, options) => record("launch", appId, options ?? null),
    terminate: async (appId) => record("terminate", appId),
    screenshot: async () => ({ ok: false, why: "no picture in a test" }),
  };
}

const node = (id, role, label, extra = {}) => ({ id, tag: null, role, label, value: null, hint: null, box: { x: 16, y: 60, w: 120, h: 40 }, actions: role === "button" ? ["tap"] : [], enabled: true, selected: false, focused: false, surface: null, ...extra });
const ORDERS = { route: "/orders", surfaces: [], nodes: [node("h", "heading", "Orders"), node("n", "button", "New order", { tag: "new-order" })] };

/** A full app: open, tree, act, idle, drawn and chrome, each answered as an app with the canvas's part would. */
const appHandlers = (extra = {}) => ({
  open: (params) => ({ ok: true, route: String(params.address).split("?")[0] }),
  tree: () => ORDERS,
  act: (params) => ({ ok: params.node?.id === "n" }),
  idle: () => ({ ok: true }),
  drawn: () => ({ drew: ["components/ui/button.tsx"], parts: [], copies: [] }),
  chrome: () => ({ ok: true }),
  ...extra,
});

/* ------------------------------------------------------------------ the app channel */

test("the app channel waits for an app's hello and counts each one; a plain status keeps its shape", async () => {
  const root = project("channel-wait", { "package.json": EXPO_PKG });
  const server = await serving(root);
  try {
    const get = async (query = "") => (await fetch(`${server.url}${CHANNEL}${query}`)).json();
    assert.deepEqual(await get(), { connected: false, hello: null }, "today's status is unchanged");
    assert.deepEqual(await get("?wait=0"), { connected: false, hello: null, generation: 0 });
    const waiting = get("?wait=3000");
    const first = await appClient(server.port, { hello: { app: "first" } });
    const heard = await waiting;
    assert.equal(heard.connected, true);
    assert.equal(heard.generation, 1);
    assert.equal(heard.hello.app, "first");
    const started = Date.now();
    assert.equal((await get("?wait=150&after=1")).generation, 1, "no new hello: the wait ends with the one there is");
    assert.ok(Date.now() - started >= 140, "and only once the wait is over");
    first.socket.close();
    await until(async () => !(await get()).connected);
    const later = get("?wait=3000&after=1");
    await appClient(server.port, { hello: { app: "second" } });
    const again = await later;
    assert.equal(again.generation, 2);
    assert.equal(again.hello.app, "second");
    const inside = await server.app.channel.waitForHello({ after: 1, timeoutMs: 0 });
    assert.equal(inside.generation, 2, "the server's own code waits the same way");
  } finally {
    await server.stop();
  }
});

test("tools find the canvas server from its record, else from the app's port file", async () => {
  const { canvasServerUrl, readServerPort, serverPortText, writeServerPort } = await load("server/app-channel.mjs");
  const root = project("port-file", { "package.json": EXPO_PKG });
  assert.equal(readServerPort(root), null);
  assert.equal(canvasServerUrl(root), null);
  writeServerPort(root, 4321, { platform: "react-native" });
  assert.equal(readServerPort(root), 4321);
  assert.equal(canvasServerUrl(root), "http://127.0.0.1:4321");
  write(root, "design-canvas/rounds/server.json", JSON.stringify({ port: 4555, pid: 1, project: root }));
  assert.equal(canvasServerUrl(root), "http://127.0.0.1:4555", "the running server's record wins over the port file");
  assert.match(serverPortText(0), /export const CANVAS_SERVER_PORT = 0;/, "the placeholder an install writes before the server ever ran");
  writeFileSync(path.join(root, "design-canvas", "generated", "canvas-server.ts"), serverPortText(0));
  rmSync(path.join(root, "design-canvas", "rounds"), { recursive: true });
  assert.equal(canvasServerUrl(root), null, "port 0 is no server");
});

/* ------------------------------------------------------------------ the driver */

test("rn-probe opens a frame through the app channel: the address, its data rules and the press go to the app as one open", async () => {
  const settings = { simulator: { driver: "rn-probe", linkBase: "exp://127.0.0.1:8081/--" } };
  const root = project("driver-open", { "package.json": EXPO_PKG, "design-canvas/settings.json": settings });
  const server = await serving(root);
  const { writeServerPort } = await load("server/app-channel.mjs");
  writeServerPort(root, server.port, { platform: "react-native" });
  const app = await appClient(server.port, { root, handlers: appHandlers() });
  try {
    const { openDriver } = await load("drivers/index.mjs");
    const device = fakeDevice();
    const driver = await openDriver({ platform: "react-native", root, settings, device });
    assert.equal(driver.name, "rn-probe");
    await driver.prepare();
    const opened = await driver.open({ address: "/orders?canvas=empty", network: [{ hold: "query Orders" }], press: "7" });
    assert.deepEqual(opened, { ok: true, route: "/orders" });
    const sent = app.seen.find((one) => one.command === "open");
    assert.deepEqual(sent.params, { address: "/orders?canvas=empty", press: "7", network: [{ hold: "query Orders" }] }, "the contract's open inputs (launchInputs)");
    const tree = await driver.tree();
    const { checkTree } = await load("drivers/tree.mjs");
    assert.deepEqual(checkTree(tree), []);
    assert.deepEqual(await driver.act({ node: tree.nodes[1], action: "tap" }), { ok: true });
    const acted = app.seen.find((one) => one.command === "act");
    assert.deepEqual(acted.params, { node: { id: "n", tag: "new-order", role: "button", label: "New order" }, action: "tap" });
    assert.deepEqual(await driver.idle({ ms: 300 }), { ok: true });
    assert.deepEqual(app.seen.find((one) => one.command === "idle").params, { ms: 300 });
    assert.deepEqual(await driver.drew(), { drew: ["components/ui/button.tsx"], parts: [], copies: [] });
    assert.deepEqual(device.calls, [], "an app already connected is never started again");
    await driver.close();
  } finally {
    app.socket.close();
    await server.stop();
  }
});

test("a fresh open reloads the app and waits for its next hello before opening", async () => {
  /* A development build reloads its bundle from inside; Expo Go is started again instead (the test after this one). */
  const settings = { simulator: { driver: "rn-probe", app: "com.example.shop", linkBase: "shop://" } };
  const devClient = { ...EXPO_PKG, dependencies: { ...EXPO_PKG.dependencies, "expo-dev-client": "6.0.0" } };
  const root = project("driver-fresh", { "package.json": devClient, "design-canvas/settings.json": settings });
  const server = await serving(root);
  const seen = [];
  let connections = 0;
  const connect = () => {
    connections += 1;
    return appClient(server.port, {
      seen,
      hello: { app: "shop", platform: "ios", run: connections },
      handlers: appHandlers({
        reload: (params, message, socket) => {
          socket.send(JSON.stringify({ id: message.id, reply: { ok: true } }));
          /* The app reloads its bundle: the line closes, and the reloaded app connects again with a new hello. */
          setTimeout(() => {
            socket.close();
            setTimeout(() => connect(), 30);
          }, 10);
          return undefined;
        },
      }),
    });
  };
  await connect();
  try {
    const { createDriver } = await load("drivers/rn-probe.mjs");
    const driver = await createDriver({ root, settings, device: fakeDevice(), serverUrl: server.url });
    const opened = await driver.open({ address: "/orders", fresh: true });
    assert.equal(opened.ok, true, opened.why);
    const commands = seen.map((one) => one.command);
    assert.deepEqual(commands.filter((one) => one !== "chrome"), ["reload", "open"]);
    assert.equal(connections, 2, "the open went to the reloaded app");
  } finally {
    await server.stop();
  }
});

test("in Expo Go a fresh open stops the app and starts it again, since a reload from inside never says hello again", async () => {
  const settings = { simulator: { driver: "rn-probe", linkBase: "exp://127.0.0.1:8081/--" } };
  const root = project("driver-fresh-expo-go", { "package.json": EXPO_PKG, "design-canvas/settings.json": settings });
  const server = await serving(root);
  const seen = [];
  let current = null;
  const connect = async () => {
    current = await appClient(server.port, { root, seen, handlers: appHandlers({ reload: () => ({ ok: true }) }) });
  };
  await connect();
  const device = fakeDevice({
    onCall: (name) => {
      if (name === "terminate") current?.socket.close();
      if (name === "openLink") setTimeout(() => connect(), 20);
    },
  });
  try {
    const { createDriver } = await load("drivers/rn-probe.mjs");
    const driver = await createDriver({ root, settings, device, serverUrl: server.url, reloadMs: 2000 });
    const started = Date.now();
    const opened = await driver.open({ address: "/orders", fresh: true });
    assert.equal(opened.ok, true, opened.why);
    assert.ok(!seen.some((one) => one.command === "reload"), "no reload is asked of Expo Go");
    assert.deepEqual(device.calls.map(([name]) => name).filter((name) => name === "terminate" || name === "openLink"), ["terminate", "openLink"]);
    assert.ok(Date.now() - started < 2000, "no wait for a reload that never comes back");
  } finally {
    current?.socket.close();
    await server.stop();
  }
});

test("a copy of the app that runs but does not answer is stopped before the app is started again", async () => {
  const settings = { simulator: { driver: "rn-probe", app: "org.example.RnBare" } };
  const root = project("driver-stuck-copy", { "package.json": BARE_PKG, "design-canvas/settings.json": settings });
  const server = await serving(root);
  let app = null;
  const device = fakeDevice({
    onCall: (name) => {
      if (name === "launch") appClient(server.port, { root, handlers: appHandlers() }).then((client) => (app = client));
    },
  });
  try {
    const { createDriver } = await load("drivers/rn-probe.mjs");
    const driver = await createDriver({ root, settings, device, serverUrl: server.url });
    const opened = await driver.open({ address: "/orders" });
    assert.equal(opened.ok, true, opened.why);
    const names = device.calls.map(([name]) => name);
    assert.ok(names.indexOf("terminate") !== -1 && names.indexOf("terminate") < names.indexOf("launch"), `stopped, then started: ${names.join(", ")}`);
  } finally {
    app?.socket.close();
    await server.stop();
  }
});

test("a press on a control below the phone's screen scrolls it into view first, so the picture shows what it changed", async () => {
  const settings = { simulator: { driver: "rn-probe", app: "org.example.RnBare" } };
  const root = project("driver-scroll-first", { "package.json": BARE_PKG, "design-canvas/settings.json": settings });
  const server = await serving(root);
  const seen = [];
  const app = await appClient(server.port, { root, seen, hello: { app: "shop", platform: "ios", window: { w: 402, h: 874 }, scale: 3, router: "react-navigation", route: "/" }, handlers: appHandlers({ act: () => ({ ok: true }) }) });
  try {
    const { createDriver } = await load("drivers/rn-probe.mjs");
    const driver = await createDriver({ root, settings, device: fakeDevice(), serverUrl: server.url });
    const below = node("q", "button", "Decrease quantity", { box: { x: 16, y: 1240, w: 120, h: 40 } });
    const onScreen = node("e", "button", "Edit", { box: { x: 16, y: 300, w: 120, h: 40 } });
    assert.deepEqual(await driver.act({ node: below, action: "tap" }), { ok: true });
    assert.deepEqual(await driver.act({ node: onScreen, action: "tap" }), { ok: true });
    const sent = seen.filter((one) => one.command === "act" || one.command === "idle").map((one) => `${one.command}${one.params.action ? ` ${one.params.action} ${one.params.node?.id}` : ""}`);
    assert.deepEqual(sent, ["act scroll q", "idle", "act tap q", "act tap e"]);
  } finally {
    app.socket.close();
    await server.stop();
  }
});

test("with no app connected, the app is started the way the settings say, and the open waits for its hello", async () => {
  const cases = [
    {
      name: "Expo Go",
      pkg: EXPO_PKG,
      settings: { simulator: { driver: "rn-probe", linkBase: "exp://127.0.0.1:8081/--" } },
      started: ["openLink", "exp://127.0.0.1:8081", "host.exp.Exponent"],
    },
    {
      name: "a development build",
      pkg: { ...EXPO_PKG, dependencies: { ...EXPO_PKG.dependencies, "expo-dev-client": "6.0.0" } },
      settings: { simulator: { driver: "rn-probe", app: "com.example.shop", linkBase: "shop://" } },
      started: ["openLink", "shop://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081", "com.example.shop"],
    },
    {
      name: "a built bare app",
      pkg: BARE_PKG,
      settings: { simulator: { driver: "rn-probe", app: "org.example.RnBare" } },
      started: ["launch", "org.example.RnBare", null],
    },
  ];
  for (const one of cases) {
    const root = project(`driver-start-${one.started[0]}-${cases.indexOf(one)}`, { "package.json": one.pkg, "design-canvas/settings.json": one.settings });
    const server = await serving(root);
    let app = null;
    const device = fakeDevice({
      onCall: (name) => {
        if (name === "openLink" || name === "launch") appClient(server.port, { handlers: appHandlers() }).then((client) => (app = client));
      },
    });
    try {
      const { createDriver } = await load("drivers/rn-probe.mjs");
      const driver = await createDriver({ root, settings: one.settings, device, serverUrl: server.url });
      const opened = await driver.open({ address: "/orders" });
      assert.equal(opened.ok, true, `${one.name}: ${opened.why}`);
      const started = device.calls.find(([name]) => name === "openLink" || name === "launch");
      assert.deepEqual(started.slice(0, 3), one.started, one.name);
    } finally {
      app?.socket.close();
      await server.stop();
    }
  }
});

test("an app that never connects, a tree that is not one, a refused press and an app that left are said in words", async () => {
  const settings = { simulator: { driver: "rn-probe", linkBase: "exp://127.0.0.1:8081/--" } };
  const root = project("driver-words", { "package.json": EXPO_PKG, "design-canvas/settings.json": settings });
  const server = await serving(root);
  try {
    const { createDriver } = await load("drivers/rn-probe.mjs");
    const silent = await createDriver({ root, settings, device: fakeDevice(), serverUrl: server.url, coldMs: 300 });
    const never = await silent.open({ address: "/orders" });
    assert.equal(never.ok, false);
    assert.match(never.why, /did not connect to the canvas server within/);
    assert.match(never.why, /design-canvas:local/, "the fix names the canvas's lines in the root layout");

    const app = await appClient(server.port, { handlers: appHandlers({ tree: () => ({ surfaces: [], nodes: [{ id: "x" }] }), act: () => ({ ok: false, why: "Pay is disabled" }) }) });
    const driver = await createDriver({ root, settings, device: fakeDevice(), serverUrl: server.url });
    await assert.rejects(() => driver.tree(), /the app's tree is not a tree: node x has no box/);
    assert.deepEqual(await driver.act({ node: node("p", "button", "Pay"), action: "tap" }), { ok: false, why: "Pay is disabled" });
    assert.deepEqual(await driver.act({ node: node("p", "button", "Pay"), action: "swipe" }), { ok: false, why: 'the rn-probe driver cannot "swipe": its actions are tap, setText, key, scroll, focus' });
    const bad = await driver.open({ address: "orders" });
    assert.equal(bad.ok, false);
    assert.match(bad.why, /an address is a route starting with \//);
    app.socket.close();
    await until(async () => !(await (await fetch(`${server.url}${CHANNEL}`)).json()).connected);
    await assert.rejects(() => driver.tree(), /no app is connected to the canvas server/);
  } finally {
    await server.stop();
  }
});

test("prepare starts the canvas server when none answers, so the app's canvas part has somewhere to connect", async () => {
  const settings = { simulator: { driver: "rn-probe", linkBase: "exp://127.0.0.1:8081/--" } };
  const root = project("driver-server", { "package.json": EXPO_PKG, "design-canvas/settings.json": settings });
  let server = null;
  const { createDriver } = await load("drivers/rn-probe.mjs");
  const { writeServerPort } = await load("server/app-channel.mjs");
  const asked = [];
  const driver = await createDriver({
    root,
    settings,
    device: fakeDevice(),
    startServer: async (at) => {
      asked.push(at);
      server = await serving(root);
      writeServerPort(root, server.port, { platform: "react-native" });
    },
  });
  try {
    await driver.prepare();
    assert.deepEqual(asked, [root]);
    const app = await appClient(server.port, { root, handlers: appHandlers() });
    assert.equal((await driver.open({ address: "/orders" })).ok, true);
    app.socket.close();
  } finally {
    await server?.stop();
  }
});

test("bare React Native: the routes come from the navigation state the app says hello with", async () => {
  const settings = { simulator: { driver: "rn-probe", app: "org.example.RnBare" } };
  const root = project("bare-routes", { "package.json": BARE_PKG, "App.tsx": "export default function App() { return null; }\n", "design-canvas/settings.json": settings });
  const server = await serving(root);
  const app = await appClient(server.port, {
    handlers: appHandlers(),
    hello: { app: "RnBare", platform: "ios", router: "react-navigation", route: "/Home", routes: [{ route: "/Home", name: "Home" }, { route: "/Settings", name: "Settings" }, { route: "/Item", name: "Item", params: true }] },
  });
  try {
    const { createDriver } = await load("drivers/rn-probe.mjs");
    const driver = await createDriver({ root, settings, device: fakeDevice(), serverUrl: server.url });
    await driver.prepare();
    const record = JSON.parse(readFileSync(path.join(root, "design-canvas", "generated", "rn-routes.json"), "utf8"));
    assert.deepEqual(record.routes.map((one) => one.route), ["/Home", "/Settings", "/Item"]);
    const { adapterFor } = await load("platforms/index.mjs");
    const adapter = await adapterFor(root);
    assert.deepEqual(adapter.routeFiles(root), [
      { route: "/Home", file: null, dynamic: false },
      { route: "/Settings", file: null, dynamic: false },
      { route: "/Item", file: null, dynamic: true },
    ]);
    const { routeFiles } = await load("explore-pages.mjs");
    assert.deepEqual(routeFiles(root, { adapter }), ["/Home", "/Settings"], "a screen that takes params is reached from a record, never guessed");
  } finally {
    app.socket.close();
    await server.stop();
  }
});

test("Open on the iPhone goes through the driver layer: a pinned frame reaches the app as its address, from a reloaded app", async () => {
  /* A development build, which reloads from inside; Expo Go is started again instead (see the Expo Go fresh open above). */
  const settings = { simulator: { driver: "rn-probe", app: "com.example.shop", linkBase: "shop://" } };
  const devClient = { ...EXPO_PKG, dependencies: { ...EXPO_PKG.dependencies, "expo-dev-client": "6.0.0" } };
  const root = project("open-through-driver", { "package.json": devClient, "design-canvas/settings.json": settings });
  const { canvasApp, listenAnyPort } = await load("server/app.mjs");
  const phone = { id: "PHONE-1", name: "iPhone 17 Pro", booted: true };
  const device = {
    ...fakeDevice(),
    label: "the iOS Simulator",
    pick: async () => ({ ok: true, device: { ...phone }, devices: [{ ...phone }] }),
    shown: async () => [],
    window: async () => ({ ok: true }),
    front: async () => ({ ok: true }),
  };
  device.at = () => device;
  /* The real driver loader (drivers/index.mjs) and the real rn-probe driver; only the phone is a stand-in. */
  const app = await canvasApp({ projectRoot: root, deviceTools: { deviceFor: () => device } });
  const { port, close } = await listenAnyPort(app.handle, app.upgrade);
  const { writeServerPort } = await load("server/app-channel.mjs");
  writeServerPort(root, port, { platform: "react-native" });
  const seen = [];
  const connect = () =>
    appClient(port, {
      root,
      seen,
      handlers: appHandlers({
        reload: (params, message, socket) => {
          socket.send(JSON.stringify({ id: message.id, reply: { ok: true } }));
          setTimeout(() => {
            socket.close();
            setTimeout(() => connect(), 30);
          }, 10);
          return undefined;
        },
      }),
    });
  await connect();
  const log = console.log;
  console.log = () => {};
  try {
    const open = `/orders?canvas=empty&design-canvas-open=shop~orders-empty`;
    const pressed = await fetch(`http://127.0.0.1:${port}/api/design-canvas/open-in-simulator?to=${encodeURIComponent(open)}`, { method: "POST", headers: { origin: `http://127.0.0.1:${port}` } });
    const said = await pressed.json();
    assert.equal(said.ok, true, said.why);
    assert.equal(said.device, "iPhone 17 Pro");
    const commands = seen.map((one) => one.command).filter((one) => one !== "chrome");
    assert.deepEqual(commands, ["reload", "open"], "each press opens a fresh app");
    const sent = seen.find((one) => one.command === "open").params;
    assert.equal(sent.address, "/orders?canvas=empty", "the pinned state goes with the address, which a deep link left out");
    assert.match(sent.press, /^\d+$/);
    assert.equal(device.calls.length, 0, "the app was running: nothing was started or linked");
  } finally {
    console.log = log;
    app.stop();
    await close();
  }
});

/* ------------------------------------------------------------------ the adapter */

test("a React Native project loads its adapter file; what it can do follows what the skill ships for the app", async () => {
  const { adapterFor } = await load("platforms/index.mjs");
  const adapter = await adapterFor(path.join(FIXTURES, "expo"));
  assert.equal(adapter.id, "react-native");
  assert.equal(adapter.file, path.join(TOOL, "platforms", "react-native.mjs"));
  assert.equal(adapter.expoRouter, true);
  const ships = (rel) => existsSync(path.join(SKILL, rel));
  const probe = ships("stubs/rn/canvas-native.tsx");
  assert.deepEqual(adapter.capabilities, {
    capture: "device",
    explorer: "device",
    slot: ships("stubs/rn/canvas-slot.tsx"),
    page: true,
    specimen: probe && ships("core/system-specimen.native.tsx"),
    system: probe && ships("core/system-specimen.native.tsx"),
    openProof: "device",
    network: probe ? "runtime" : "none",
    abortsWrites: probe,
  });
  assert.equal(adapter.openDriver, null, "every tool opens the driver the settings name (drivers/index.mjs), so all agree");
  const next = await adapterFor(path.join(FIXTURES, "next"));
  assert.equal(next.file, null, "a Next app never loads an adapter file");
});

test("Expo Router route files: groups and index leave the address, layouts and special files are skipped, records are dynamic", async () => {
  const { adapterFor } = await load("platforms/index.mjs");
  const routesTree = {
    "_layout.tsx": "",
    "(tabs)/_layout.tsx": "",
    "(tabs)/index.tsx": "",
    "(tabs)/settings.tsx": "",
    "items/[id].tsx": "",
    "items/new.tsx": "",
    "items/index.tsx": "",
    "+not-found.tsx": "",
    "+html.tsx": "",
    "api/hello+api.ts": "",
    "_sitemap.tsx": "",
    "design-canvas/explore/[slug]/[question]/[option].tsx": "",
    "about.ios.tsx": "",
    "about.android.tsx": "",
    "about.web.tsx": "",
    "sheet.tsx": "",
    "docs/[...rest].tsx": "",
    "notes.md": "",
    ".hidden.tsx": "",
  };
  const want = (prefix) => [
    { route: "/", file: `${prefix}/(tabs)/index.tsx`, dynamic: false },
    { route: "/about", file: `${prefix}/about.ios.tsx`, dynamic: false },
    { route: "/docs/[...rest]", file: `${prefix}/docs/[...rest].tsx`, dynamic: true },
    { route: "/items", file: `${prefix}/items/index.tsx`, dynamic: false },
    { route: "/items/[id]", file: `${prefix}/items/[id].tsx`, dynamic: true },
    { route: "/items/new", file: `${prefix}/items/new.tsx`, dynamic: false },
    { route: "/settings", file: `${prefix}/(tabs)/settings.tsx`, dynamic: false },
    { route: "/sheet", file: `${prefix}/sheet.tsx`, dynamic: false },
  ];
  const files = (prefix) => Object.fromEntries(Object.entries(routesTree).map(([rel, text]) => [`${prefix}/${rel}`, text]));
  for (const prefix of ["app", "src/app"]) {
    const root = project(`expo-routes-${prefix.replace("/", "-")}`, { "package.json": EXPO_PKG, ...files(prefix) });
    const adapter = await adapterFor(root);
    assert.deepEqual(adapter.routeFiles(root), want(prefix), prefix);
  }
  /* A monorepo: the app one folder down. Called with the project root, the files are named from it; with the app folder, from there. */
  const mono = project("expo-routes-mono", {
    "package.json": { name: "mono", private: true, workspaces: ["apps/*"] },
    "apps/mobile/package.json": EXPO_PKG,
    ...files("apps/mobile/src/app"),
  });
  const adapter = await adapterFor(mono);
  assert.equal(adapter.appDir, path.join("apps", "mobile"));
  assert.deepEqual(adapter.routeFiles(mono), want("apps/mobile/src/app"));
  assert.deepEqual(adapter.routeFiles(path.join(mono, "apps", "mobile")), want("src/app"));
  const { routeFiles, routeTable, sourceOf } = await load("explore-pages.mjs");
  assert.deepEqual(routeFiles(path.join(mono, "apps", "mobile"), { adapter }), ["/", "/about", "/items", "/items/new", "/settings", "/sheet"]);
  assert.equal(sourceOf(routeTable(path.join(mono, "apps", "mobile"), { adapter }), "/items/1041"), "src/app/items/[id].tsx");
});

test("the raw table: React Native's own controls beside the web tags, as the component index reads them", async () => {
  const { adapterFor } = await load("platforms/index.mjs");
  const { rawTableFor, RAW_CONTROLS } = await load("lang/raw-controls.mjs");
  const adapter = await adapterFor(path.join(FIXTURES, "expo"));
  assert.deepEqual(rawTableFor("react-native", adapter), rawTableFor("react-native"), "the adapter's table is the platform's, name for name");
  for (const [name, job] of Object.entries({ ...RAW_CONTROLS.web, ...RAW_CONTROLS["react-native"] })) assert.ok(adapter.rawControls[job].includes(name), `${name} is a ${job}`);
  const root = project("raw-index", {
    "package.json": EXPO_PKG,
    "components/ui/button.tsx": 'import { Pressable, Text } from "react-native";\nexport function Button({ title }) {\n  return <Pressable><Text>{title}</Text></Pressable>;\n}\n',
    "app/index.tsx": 'import { Button } from "../components/ui/button";\nimport { Pressable, Switch, Text } from "react-native";\nexport default function Home() {\n  return <><Button title="a" /><Pressable onPress={go}><Text>Go</Text></Pressable><Pressable onPress={back} /><Switch /></>;\n}\n',
  });
  const { buildIndex } = await load("components.mjs");
  const index = buildIndex({ root, registry: null, adapter: await adapterFor(root) });
  assert.equal(index.rawJobs.Pressable, "button");
  assert.deepEqual(index.raw["app/index.tsx"], { Pressable: 1, Switch: 1 }, "a Pressable counts only around a single text label; the childless one is not a button");
});

test("the option registry is today's: generated/explore.tsx byte for byte", async () => {
  const { adapterFor } = await load("platforms/index.mjs");
  const { writeOptionRegistry } = await load("explore-map.mjs");
  const files = {
    "package.json": EXPO_PKG,
    "design-canvas/project/explore/checkout/map.json": { questions: [{ id: "pay", question: "How does paying look?", states: ["default"] }] },
    "design-canvas/project/explore/checkout/pay/1-sheet.tsx": "export const states = { default: () => null };\n",
    "design-canvas/project/explore/checkout/pay/2-inline.tsx": "export const states = { default: () => null };\n",
  };
  const today = project("registry-today", files);
  const withAdapter = project("registry-adapter", files);
  writeOptionRegistry(path.join(today, "design-canvas"));
  const adapter = await adapterFor(withAdapter);
  writeOptionRegistry(path.join(withAdapter, "design-canvas"), { option: adapter.option });
  const read = (root) => readFileSync(path.join(root, "design-canvas", "generated", "explore.tsx"), "utf8");
  assert.match(read(today), /checkout\/pay\/1-sheet/);
  assert.equal(read(withAdapter), read(today));
});

/** A scratch skill holding the files the React Native in-app part ships (wave 3, R.1), so the plan can be read with and without them. */
function skillWithProbe() {
  const skill = path.join(scratch, "skill-with-probe");
  if (existsSync(skill)) return skill;
  cpSync(path.join(SKILL, "stubs"), path.join(skill, "stubs"), { recursive: true });
  cpSync(path.join(SKILL, "core"), path.join(skill, "core"), { recursive: true, filter: (source) => !source.includes("__tests__") });
  write(skill, "stubs/rn/canvas-native.tsx", "export function CanvasNative() { return null; }\n");
  write(skill, "stubs/rn/canvas-slot.tsx", "export function CanvasSlot() { return null; }\n");
  write(skill, "core/system-specimen.native.tsx", "export default function Specimen() { return null; }\n");
  return skill;
}
const skillWithoutProbe = () => {
  const skill = path.join(scratch, "skill-without-probe");
  if (existsSync(skill)) return skill;
  cpSync(path.join(SKILL, "stubs"), path.join(skill, "stubs"), { recursive: true, filter: (source) => !source.includes(`${path.sep}rn`) });
  cpSync(path.join(SKILL, "core"), path.join(skill, "core"), { recursive: true, filter: (source) => !source.includes("__tests__") && !source.endsWith("system-specimen.native.tsx") });
  return skill;
};

const EXPO_LAYOUT = `import { DarkTheme, DefaultTheme, ThemeProvider } from "@react-navigation/native";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";

export default function RootLayout() {
  return (
    <ThemeProvider value={DefaultTheme}>
      <Stack>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      </Stack>
      <StatusBar style="auto" />
    </ThemeProvider>
  );
}
`;

/** The install context the installer hands `installPlan` (installPlanOf in scripts/in-project.mjs). */
async function planFor(root, { skill, needs = {}, settings = null } = {}) {
  const { adapterFor } = await load("platforms/index.mjs");
  const adapter = await adapterFor(root);
  const ctx = {
    root,
    skill,
    canvasDir: path.join(root, "design-canvas"),
    platform: adapter.platform,
    stack: adapter.stack,
    expoRouter: adapter.expoRouter,
    appDir: adapter.appDir,
    why: adapter.why,
    needs: { pin: false, specimen: false, explore: false, ...needs },
    declarations: null,
    settings,
    fresh: settings === null,
  };
  const { checkPlan } = await import(pathToFileURL(path.join(SKILL, "scripts", "in-project.mjs")).href);
  const raw = await adapter.installPlan(ctx);
  const { plan, problems } = checkPlan(raw, { target: root, skill });
  assert.deepEqual(problems, [], "the plan is one the installer takes");
  return { plan, raw };
}

test("install plan, an Expo app with an exploration: the option route and the registry starter, as today's install wrote them", async () => {
  const { nativeOptionRoute } = await load("option-lint.mjs");
  const files = { "package.json": EXPO_PKG, "src/app/_layout.tsx": EXPO_LAYOUT };
  const twin = project("plan-explore-twin", files);
  const today = nativeOptionRoute({ root: twin, skillDir: SKILL, canvasDir: path.join(twin, "design-canvas") });
  const root = project("plan-explore", files);
  const { plan } = await planFor(root, { skill: skillWithoutProbe(), needs: { explore: true }, settings: { simulator: { linkBase: "exp://127.0.0.1:8081/--" } } });
  const route = plan.files.find((one) => one.path === today);
  assert.ok(route, `the option route ${today} is in the plan`);
  assert.equal(route.text, readFileSync(path.join(twin, today), "utf8"));
  assert.ok(plan.files.some((one) => one.path === "design-canvas/generated/explore.tsx" && one.from.endsWith(path.join("stubs", "generated-explore.starter.tsx")) && one.overwrite === false));
  assert.deepEqual(plan.kit, ["types.ts", "system.ts"], "no native specimen in this skill: today's kit");
  assert.deepEqual(plan.localLines, [], "no canvas part in this skill: no line in the team's files");
  assert.deepEqual(plan.todo, []);
  assert.deepEqual(plan.settings, {}, "an existing canvas keeps its settings");
});

test("install plan, a declared state: the pin is the canvas's part in the app when the skill ships it, else a printed to-do", async () => {
  const files = { "package.json": EXPO_PKG, "src/app/_layout.tsx": EXPO_LAYOUT };
  /* No in-app part in the skill: the state cannot be pinned, and the to-do says so. */
  const bare = await planFor(project("plan-pin-none", files), { skill: skillWithoutProbe(), needs: { pin: true, specimen: true }, settings: {} });
  assert.equal(bare.plan.todo.length, 2);
  assert.match(bare.plan.todo[0], /a screen declares a state, and this skill has no React Native part for the app yet, so a frame that names a state shows the screen as it opens/);
  assert.match(bare.plan.todo[1], /project\/system\.tsx declares a set/);

  /* The skill ships it: the part, its line in the root layout, the kit with the native specimen. */
  const skill = skillWithProbe();
  const root = project("plan-pin", files);
  const { plan } = await planFor(root, { skill, needs: { pin: true }, settings: { simulator: { driver: "rn-probe" } } });
  const paths = plan.files.map((one) => [one.path, one.overwrite]);
  assert.deepEqual(paths, [
    ["design-canvas/project/canvas-native.tsx", true],
    ["design-canvas/generated/canvas-server.ts", false],
    ["design-canvas/project/states.ts", true],
    ["design-canvas/generated/explore.tsx", false],
  ]);
  assert.ok(plan.files.find((one) => one.path === "design-canvas/project/states.ts").from.endsWith(path.join("stubs", "rn", "states.starter.ts")), "the React Native states starter, which exports the pin function");
  assert.deepEqual(plan.kit, ["types.ts", "system.ts", "system-specimen.native.tsx"]);
  assert.deepEqual(plan.todo, []);
  assert.equal(plan.localLines.length, 1);
  const [line] = plan.localLines;
  assert.equal(line.file, "src/app/_layout.tsx");
  const added = line.add(EXPO_LAYOUT);
  assert.match(added, /^import \{ CanvasNative \} from "\.\.\/\.\.\/design-canvas\/project\/canvas-native"; \/\/ design-canvas:local$/m);
  assert.match(added, /^import \{ pinCanvasState \} from "\.\.\/\.\.\/design-canvas\/project\/states"; \/\/ design-canvas:local$/m);
  assert.match(added, /^ {6}<CanvasNative pin=\{pinCanvasState\} \/>\{\/\* design-canvas:local \*\/\}\n {6}<Stack>$/m, "beside the root navigator, inside the providers, with no space JSX would render as text");
  const { addedLinesProblem } = await import(pathToFileURL(path.join(SKILL, "scripts", "seams.mjs")).href);
  assert.equal(addedLinesProblem(EXPO_LAYOUT, added), null, "added, marked lines only");
  assert.ok(line.has.test ? line.has.test(added) : line.has(added));
  assert.equal(line.add("import { Stack } from \"expo-router\";\n\nexport default function RootLayout() {\n  return <Stack />;\n}\n"), null, "a navigator with no wrapper has no place: a to-do");
  assert.match(line.todo, /<CanvasNative pin=\{pinCanvasState\} \/>/);

  /* The same canvas reaching frames by deep links: they carry no state, so the to-do says how to pin it. */
  const linked = await planFor(project("plan-pin-link", files), { skill, needs: { pin: true }, settings: { simulator: { linkBase: "exp://127.0.0.1:8081/--" } } });
  assert.equal(linked.plan.todo.length, 1);
  assert.match(linked.plan.todo[0], /reaches frames by deep links, which leave the state out: set "driver": "rn-probe" under "simulator"/);

  /* A new canvas of an app that runs in Expo Go: Expo Go's link and no driver, written into the new settings. */
  const fresh = await planFor(project("plan-fresh", { ...files, "package.json": { ...EXPO_PKG, scripts: { start: "expo start --port 8090" } } }), { skill });
  assert.deepEqual(fresh.plan.settings, { simulator: { linkBase: "exp://127.0.0.1:8090/--" } }, "no driver named: deep links (the link driver) until rn-probe is proved in Expo Go");
  const freshToday = await planFor(project("plan-fresh-today", files), { skill: skillWithoutProbe() });
  assert.deepEqual(freshToday.plan.settings, { simulator: { linkBase: "exp://127.0.0.1:8081/--" } }, "without the part, the same deep links");
});

test("install plan, bare React Native: the part goes inside the NavigationContainer, with the app's navigation ref", async () => {
  const app = `import { NavigationContainer, createNavigationContainerRef } from "@react-navigation/native";
import { Stack } from "./navigation";

export const navigationRef = createNavigationContainerRef();

export default function App() {
  return (
    <NavigationContainer ref={navigationRef} linking={linking}>
      <Stack />
    </NavigationContainer>
  );
}
`;
  const root = project("plan-bare", { "package.json": BARE_PKG, "App.tsx": app });
  const { plan } = await planFor(root, { skill: skillWithProbe(), needs: { explore: true }, settings: { simulator: { driver: "rn-probe", app: "org.example.RnBare" } } });
  assert.ok(!plan.files.some((one) => one.path.includes("[option]")), "no Expo Router: options are drawn by the canvas's part, no route file");
  const [line] = plan.localLines;
  assert.equal(line.file, "App.tsx");
  const added = line.add(app);
  assert.match(added, /^ {6}<CanvasNative pin=\{pinCanvasState\} navigation=\{navigationRef\} linking=\{linking\} \/>\{\/\* design-canvas:local \*\/\}\n {6}<Stack \/>$/m, "the pin first, then what the container names");
  assert.match(added, /^import \{ CanvasNative \} from "\.\/design-canvas\/project\/canvas-native"; \/\/ design-canvas:local$/m);
});

test("prepare: Metro's status first, then the app's hello", async () => {
  const { adapterFor } = await load("platforms/index.mjs");
  const root = project("prepare", { "package.json": EXPO_PKG });
  const adapter = await adapterFor(root);
  const answers = (map) => async (url) => {
    for (const [prefix, answer] of Object.entries(map))
      if (String(url).startsWith(prefix)) {
        if (answer instanceof Error) throw answer;
        return new Response(typeof answer === "string" ? answer : JSON.stringify(answer), { status: 200 });
      }
    throw new Error(`fetch failed: ${url}`);
  };
  const linkSettings = { simulator: { linkBase: "exp://127.0.0.1:8081/--" } };
  const ok = await adapter.prepare({ root, settings: linkSettings, platform: "react-native", fetch: answers({ "http://127.0.0.1:8081/status": "packager-status:running" }) });
  assert.equal(ok.rebuilt, false);
  assert.match(ok.why, /Metro is running on port 8081; the app runs in Expo Go/);
  const down = await adapter.prepare({ root, settings: linkSettings, platform: "react-native", fetch: answers({}) });
  assert.match(down.error, /Metro is not running on port 8081: start it in the app's folder with npx expo start, then run this again/);

  write(root, "design-canvas/generated/canvas-server.ts", "export const CANVAS_SERVER_PORT = 4999;\n");
  const probeSettings = { simulator: { driver: "rn-probe", linkBase: "exp://127.0.0.1:8081/--" } };
  const hello = { connected: true, hello: { type: "hello", app: "shop", platform: "ios", window: { w: 402, h: 874 } }, generation: 3 };
  const connected = await adapter.prepare({
    root,
    settings: probeSettings,
    platform: "react-native",
    fetch: answers({ "http://127.0.0.1:8081/status": "packager-status:running", [`http://127.0.0.1:4999${CHANNEL}`]: hello }),
  });
  assert.match(connected.why, /the app is connected to the canvas server \(shop on ios, 402x874 points\)/);
  const waiting = await adapter.prepare({
    root,
    settings: probeSettings,
    platform: "react-native",
    fetch: answers({ "http://127.0.0.1:8081/status": "packager-status:running", [`http://127.0.0.1:4999${CHANNEL}`]: { connected: false, hello: null, generation: 0 } }),
  });
  assert.match(waiting.why, /no app is connected to the canvas server yet: the first frame starts it in Expo Go/);
});

test("Expo Go or a development build, per the settings first, then the app's own packages", async () => {
  const { runtimeOf } = await load("platforms/react-native.mjs");
  const at = (name, files) => project(`runtime-${name}`, files);
  const expo = at("expo", { "package.json": EXPO_PKG });
  const devClient = at("dev", { "package.json": { ...EXPO_PKG, dependencies: { ...EXPO_PKG.dependencies, "expo-dev-client": "6.0.0" } }, "app.json": { expo: { scheme: "shop", ios: { bundleIdentifier: "com.example.shop" }, android: { package: "com.example.shop" } } } });
  const bare = at("bare", { "package.json": BARE_PKG });
  const pick = (one) => ({ kind: one.kind, appId: one.appId, start: one.start });
  assert.deepEqual(pick(runtimeOf({ root: expo, settings: {} })), { kind: "expo-go", appId: "host.exp.Exponent", start: { link: "exp://127.0.0.1:8081" } });
  assert.deepEqual(pick(runtimeOf({ root: expo, settings: {}, platform: "android" })), { kind: "expo-go", appId: "host.exp.exponent", start: { link: "exp://127.0.0.1:8081" } });
  assert.deepEqual(pick(runtimeOf({ root: devClient, settings: {} })), {
    kind: "dev-client",
    appId: "com.example.shop",
    start: { link: "shop://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081" },
  });
  assert.equal(runtimeOf({ root: devClient, settings: { simulator: { linkBase: "exp://127.0.0.1:8081/--" } } }).kind, "expo-go", "the settings win: this canvas runs the app in Expo Go");
  assert.deepEqual(pick(runtimeOf({ root: bare, settings: { simulator: { app: "org.example.RnBare" } } })), { kind: "built", appId: "org.example.RnBare", start: { launch: "org.example.RnBare" } });
  const nameless = runtimeOf({ root: bare, settings: {} });
  assert.equal(nameless.appId, null);
  assert.match(nameless.why, /name the app's id: "app" under "simulator"/);
  assert.match(runtimeOf({ root: devClient, settings: {} }).why, /a development build \(expo-dev-client is among its packages\)/);
});
