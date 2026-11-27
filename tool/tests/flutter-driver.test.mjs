/**
 * The Flutter app driver (tool/drivers/flutter.mjs): the tools reach a running Flutter app through its Dart VM service, a
 * WebSocket speaking JSON-RPC, where the canvas's in-app file (stubs/flutter/design_canvas.dart) registers its service
 * extensions. Proved against a fake VM service on a real socket, with Node's own WebSocket client as the driver's: no Flutter,
 * no device. The in-app files are checked against the driver by their text: every extension the driver calls is registered,
 * and the mark words are the contract's.
 *
 *   node --test tool/tests/flutter-driver.test.mjs
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { MARKS } from "../drivers/contract.mjs";
import { fakeClock } from "../drivers/fake.mjs";
import { checkDriver, openDriver } from "../drivers/index.mjs";
import { checkTree } from "../drivers/tree.mjs";
import {
  EXTENSIONS,
  RAW_WIDGETS,
  createFlutterDriver,
  drewOf,
  flutterRunCommand,
  flutterTree,
  semanticsActionOf,
  vmServiceUrl,
} from "../drivers/flutter.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STUBS = path.resolve(HERE, "..", "..", "stubs", "flutter");
const scratch = mkdtempSync(path.join(tmpdir(), "canvas-flutter-driver-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/* ------------------------------------------------------------------ a fake VM service on a real socket */

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/** One WebSocket text frame, unmasked, as a server sends it. */
function textFrame(text) {
  const payload = Buffer.from(text, "utf8");
  const length = payload.length;
  const head = length < 126 ? Buffer.from([0x81, length]) : length < 65536 ? Buffer.from([0x81, 126, length >> 8, length & 255]) : Buffer.concat([Buffer.from([0x81, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(length)); return b; })()]);
  return Buffer.concat([head, payload]);
}

/** Masked client frames out of a byte stream: `{ opcode, payload }` each, and what is left over. */
function readFrames(buffer) {
  const frames = [];
  let at = 0;
  while (buffer.length - at >= 2) {
    const opcode = buffer[at] & 0x0f;
    let length = buffer[at + 1] & 0x7f;
    const masked = (buffer[at + 1] & 0x80) !== 0;
    let offset = at + 2;
    if (length === 126) {
      if (buffer.length < offset + 2) break;
      length = buffer.readUInt16BE(offset);
      offset += 2;
    } else if (length === 127) {
      if (buffer.length < offset + 8) break;
      length = Number(buffer.readBigUInt64BE(offset));
      offset += 8;
    }
    const maskAt = offset;
    if (masked) offset += 4;
    if (buffer.length < offset + length) break;
    const payload = Buffer.from(buffer.subarray(offset, offset + length));
    if (masked) for (let i = 0; i < payload.length; i += 1) payload[i] ^= buffer[maskAt + (i % 4)];
    frames.push({ opcode, payload });
    at = offset + length;
  }
  return { frames, rest: buffer.subarray(at) };
}

/**
 * A fake Dart VM service: `getVM`, `getIsolate` and the extensions, answered by `answers[method](params, vm)`. The canvas's
 * extensions appear on the isolate after `registerAfter` reads of it, as they do while the app's `main` is still starting.
 * `calls` keeps every request; `silent` methods are never answered.
 */
async function fakeVm({ answers = {}, registerAfter = 0, isolates = null, silent = [] } = {}) {
  const vm = {
    calls: [],
    sockets: new Set(),
    reads: 0,
    isolates: isolates ?? [
      { id: "isolates/1", name: "main", extensions: Object.values(EXTENSIONS) },
      { id: "isolates/2", name: "helper", extensions: [] },
    ],
    reassembled: 0,
    session: "s1",
  };
  const server = http.createServer((req, res) => res.writeHead(404).end());
  server.on("upgrade", (req, socket) => {
    const accept = createHash("sha1").update(`${req.headers["sec-websocket-key"]}${GUID}`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    vm.sockets.add(socket);
    vm.path = req.url;
    socket.on("close", () => vm.sockets.delete(socket));
    socket.on("error", () => vm.sockets.delete(socket));
    let pending = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      const { frames, rest } = readFrames(Buffer.concat([pending, chunk]));
      pending = Buffer.from(rest);
      for (const { opcode, payload } of frames) {
        if (opcode === 8) {
          vm.closed = true;
          socket.end(Buffer.from([0x88, 0]));
          continue;
        }
        if (opcode !== 1) continue;
        const request = JSON.parse(payload.toString("utf8"));
        vm.calls.push(request);
        if (silent.includes(request.method)) continue;
        Promise.resolve(answer(request)).then((reply) => {
          if (!socket.destroyed) socket.write(textFrame(JSON.stringify({ jsonrpc: "2.0", id: request.id, ...reply })));
        });
      }
    });
  });
  const answer = async (request) => {
    const { method, params = {} } = request;
    if (method === "getVM") return { result: { type: "VM", isolates: vm.isolates.map(({ id, name }) => ({ type: "@Isolate", id, name })) } };
    if (method === "getIsolate") {
      const isolate = vm.isolates.find((one) => one.id === params.isolateId);
      if (!isolate) return { result: { type: "Sentinel", kind: "Collected" } };
      vm.reads += 1;
      const registered = vm.reads > registerAfter ? isolate.extensions : [];
      return { result: { type: "Isolate", id: isolate.id, name: isolate.name, extensionRPCs: registered } };
    }
    if (method.startsWith("ext.")) {
      const isolate = vm.isolates.find((one) => one.id === params.isolateId);
      if (!isolate || !isolate.extensions.includes(method))
        return { error: { code: -32602, message: "Invalid params", data: { details: `getIsolate: invalid 'isolateId' parameter: ${params.isolateId}` } } };
      const reply = answers[method];
      if (!reply) return { error: { code: -32601, message: "Method not found" } };
      const result = await reply(params, vm);
      if (result && result.$error) return { error: result.$error };
      return { result: { type: "_extensionType", method, ...result } };
    }
    return { error: { code: -32601, message: "Method not found" } };
  };
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  vm.port = server.address().port;
  vm.http = `http://127.0.0.1:${vm.port}/AbC123xyz=/`;
  vm.close = () =>
    new Promise((resolve) => {
      for (const socket of vm.sockets) socket.destroy();
      server.close(resolve);
    });
  /** The app's last answer to `where`, which `reload` and `restart` move on. */
  vm.where = (extra = {}) => ({ route: "/trips", idle: true, reassembled: vm.reassembled, session: vm.session, ...extra });
  return vm;
}

/** A project folder whose `flutter run` wrote the VM service address (and, when given, its process id). */
function project(name, { vmService = null, pid = null } = {}) {
  const root = path.join(scratch, name);
  mkdirSync(path.join(root, "design-canvas", "rounds"), { recursive: true });
  if (vmService) writeFileSync(path.join(root, "design-canvas", "rounds", "vm-service.txt"), `${vmService}\n`);
  if (pid !== null) writeFileSync(path.join(root, "design-canvas", "rounds", "flutter.pid"), `${pid}\n`);
  return root;
}

const quick = { clock: fakeClock(), callTimeoutMs: 400, connectLimitMs: 2_000 };

/* ------------------------------------------------------------------ the address of the VM service */

test("the VM service address flutter run writes becomes its WebSocket address", () => {
  assert.equal(vmServiceUrl("http://127.0.0.1:53210/AbC123xyz=/"), "ws://127.0.0.1:53210/AbC123xyz=/ws");
  assert.equal(vmServiceUrl("  http://127.0.0.1:53210/AbC123xyz=/\n"), "ws://127.0.0.1:53210/AbC123xyz=/ws");
  assert.equal(vmServiceUrl("http://127.0.0.1:53210/AbC123xyz="), "ws://127.0.0.1:53210/AbC123xyz=/ws");
  assert.equal(vmServiceUrl("ws://127.0.0.1:53210/AbC123xyz=/ws"), "ws://127.0.0.1:53210/AbC123xyz=/ws");
  assert.equal(vmServiceUrl("https://[::1]:8181/t0k=/"), "wss://[::1]:8181/t0k=/ws");
  assert.throws(() => vmServiceUrl(""), /no VM service address/);
  assert.throws(() => vmServiceUrl("hello"), /not a VM service address: "hello"/);
});

test("the run command names the canvas's entrypoint and the two files the tools read, from the project root", () => {
  const root = "/work/app";
  assert.equal(
    flutterRunCommand({ root }),
    "flutter run -d <device id from `flutter devices`> -t design-canvas/flutter/canvas_main.dart --pid-file design-canvas/rounds/flutter.pid --vmservice-out-file design-canvas/rounds/vm-service.txt",
  );
  const settings = {
    simulator: { device: "6A1B-UDID" },
    flutter: { target: "/work/app/design-canvas/flutter/canvas_main.dart", vmService: "/work/app/out/vm.txt", pidFile: "/work/app/out/app.pid" },
  };
  assert.equal(flutterRunCommand({ root, settings }), "flutter run -d 6A1B-UDID -t design-canvas/flutter/canvas_main.dart --pid-file out/app.pid --vmservice-out-file out/vm.txt");
  assert.equal(flutterRunCommand({ root, settings: { simulator: { device: "booted" } } }).split(" ").slice(0, 4).join(" "), "flutter run -d <device");
  assert.equal(flutterRunCommand({ root, device: { platform: "android" }, settings: { emulator: { device: "emulator-5554" } } }).split(" ")[3], "emulator-5554");
});

/* ------------------------------------------------------------------ loading and connecting */

test("the loader opens the flutter driver by the platform's default, and it answers the whole interface", async () => {
  const vm = await fakeVm();
  try {
    const root = project("loads", { vmService: vm.http });
    const driver = await openDriver({ platform: "flutter", root, settings: {}, device: { platform: "ios" }, ...quick });
    assert.equal(driver.name, "flutter");
    checkDriver(driver);
    for (const method of ["drew", "renderPart", "reload", "restart", "where"]) assert.equal(typeof driver[method], "function", method);
    await driver.close();
  } finally {
    await vm.close();
  }
});

test("prepare refuses an app that is not running, with the one command that starts it", async () => {
  const root = project("not-running");
  const driver = createFlutterDriver({ root, settings: { simulator: { device: "UDID-1" } }, ...quick });
  await assert.rejects(
    () => driver.prepare(),
    (error) => {
      assert.match(error.message, /^the Flutter app is not running for the canvas \(no design-canvas\/rounds\/vm-service\.txt\)/);
      assert.match(error.message, /flutter run -d UDID-1 -t design-canvas\/flutter\/canvas_main\.dart --pid-file design-canvas\/rounds\/flutter\.pid --vmservice-out-file design-canvas\/rounds\/vm-service\.txt/);
      return true;
    },
  );
  await driver.close();
});

test("prepare refuses an address nothing answers at: the app was stopped after it wrote the file", async () => {
  const vm = await fakeVm();
  const gone = vm.http;
  await vm.close();
  const root = project("stopped", { vmService: gone });
  const driver = createFlutterDriver({ root, ...quick });
  await assert.rejects(() => driver.prepare(), /the Flutter app's VM service does not answer at ws:\/\/127\.0\.0\.1:\d+\/AbC123xyz=\/ws.*flutter run -d/s);
  await driver.close();
});

test("prepare finds the isolate the canvas's extensions are registered on, waiting while the app starts", async () => {
  const vm = await fakeVm({ registerAfter: 3, answers: { [EXTENSIONS.where]: (_, v) => v.where() } });
  try {
    const root = project("starting", { vmService: vm.http });
    const driver = createFlutterDriver({ root, ...quick });
    const prepared = await driver.prepare();
    assert.equal(prepared.rebuilt, false);
    assert.match(prepared.why, /hot reload/);
    assert.equal(driver.isolateId(), "isolates/1");
    assert.equal(vm.path, "/AbC123xyz=/ws");
    assert.ok(vm.calls.filter((one) => one.method === "getIsolate").length >= 4, "it read the isolates again until the extensions were there");
    await driver.close();
    for (let tries = 0; tries < 50 && vm.sockets.size > 0; tries += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(vm.closed, true, "close() says goodbye on the socket");
    assert.equal(vm.sockets.size, 0, "and the socket is gone");
  } finally {
    await vm.close();
  }
});

test("prepare refuses an app started without the canvas's entrypoint", async () => {
  const vm = await fakeVm({ isolates: [{ id: "isolates/9", name: "main", extensions: ["ext.flutter.reassemble"] }] });
  try {
    const root = project("no-entrypoint", { vmService: vm.http });
    const driver = createFlutterDriver({ root, ...quick, connectLimitMs: 300 });
    await assert.rejects(() => driver.prepare(), /runs without the canvas's entrypoint.*-t design-canvas\/flutter\/canvas_main\.dart/s);
    await driver.close();
  } finally {
    await vm.close();
  }
});

/* ------------------------------------------------------------------ open */

test("open sends the frame's address, press and network rules to the app as one extension call, every value a string", async () => {
  const vm = await fakeVm({ answers: { [EXTENSIONS.open]: () => ({ ok: true, known: true, route: "/trips" }) } });
  try {
    const root = project("open", { vmService: vm.http });
    const driver = createFlutterDriver({ root, settings: { allowWrites: ["/api/session"] }, ...quick });
    const rules = [{ hold: "/api/trips" }, { writes: "abort" }];
    const opened = await driver.open({ address: "/trips?canvas=empty", network: rules, press: 2, fresh: true });
    assert.deepEqual(opened, { ok: true, known: true, route: "/trips" });
    const call = vm.calls.find((one) => one.method === EXTENSIONS.open);
    assert.deepEqual(call.params, {
      isolateId: "isolates/1",
      address: "/trips?canvas=empty",
      press: "2",
      network: JSON.stringify(rules),
      allow: JSON.stringify(["/api/session"]),
      fresh: "true",
    });
    for (const value of Object.values(call.params)) assert.equal(typeof value, "string");
    await driver.close();
  } finally {
    await vm.close();
  }
});

test("open refuses an address the canvas never writes before asking the app, and passes the app's own refusal on", async () => {
  const vm = await fakeVm({ answers: { [EXTENSIONS.open]: (params) => (params.address.includes("missing") ? { ok: false, why: "no option missing/q/1 in this build" } : { ok: true }) } });
  try {
    const root = project("open-refused", { vmService: vm.http });
    const driver = createFlutterDriver({ root, ...quick });
    const bad = await driver.open({ address: "trips" });
    assert.equal(bad.ok, false);
    assert.match(bad.why, /an address is a route starting with \//);
    assert.equal(vm.calls.filter((one) => one.method === EXTENSIONS.open).length, 0);
    const refused = await driver.open({ address: "/design-canvas/explore/missing/q/1?state=default" });
    assert.deepEqual(refused, { ok: false, why: "no option missing/q/1 in this build" });
    await driver.close();
  } finally {
    await vm.close();
  }
});

test("an extension that throws in the app comes back as a refusal with the app's words, never a hang", async () => {
  const vm = await fakeVm({
    answers: { [EXTENSIONS.open]: () => ({ $error: { code: -32000, message: "Server error", data: { details: "Bad state: No GoRouter found in context" } } }) },
    silent: [EXTENSIONS.tree],
  });
  try {
    const root = project("open-throws", { vmService: vm.http });
    const driver = createFlutterDriver({ root, ...quick });
    const opened = await driver.open({ address: "/trips" });
    assert.equal(opened.ok, false);
    assert.match(opened.why, /ext\.designCanvas\.open failed: Server error \(Bad state: No GoRouter found in context\)/);
    await assert.rejects(() => driver.tree(), /ext\.designCanvas\.tree: no answer within 0\.4 s/);
    await driver.close();
  } finally {
    await vm.close();
  }
});

/* ------------------------------------------------------------------ the tree */

/** What the app's `tree` extension answers: semantics nodes in paint order, rects in logical pixels on the whole window. */
const RAW_TREE = {
  route: "/trips",
  scale: 3,
  nodes: [
    { id: 0, parent: null, identifier: "", label: "", value: "", hint: "", rect: [0, 0, 402, 874], flags: [], actions: [], role: "none" },
    { id: 1, parent: 0, identifier: "canvas-pinned", label: "", value: "", hint: "", rect: [0, 0, 402, 874], flags: [], actions: [], role: "none" },
    { id: 2, parent: 1, identifier: "", label: "Trips", value: "", hint: "", rect: [16, 60, 386, 100], flags: ["isHeader"], actions: [], role: "none" },
    { id: 3, parent: 1, identifier: "new-trip", label: "New trip", value: "", hint: "", rect: [300, 60, 386, 100], flags: ["isButton", "hasEnabledState", "isEnabled", "isFocusable"], actions: ["tap", "focus"], role: "none" },
    { id: 4, parent: 1, identifier: "", label: "Search", value: "Lis", hint: "Search trips", rect: [16, 110, 386, 158], flags: ["isTextField", "hasEnabledState", "isEnabled", "isFocusable", "isFocused"], actions: ["tap", "setText", "focus"], role: "none" },
    { id: 5, parent: 1, identifier: "", label: "Lisbon, 3 nights", value: "", hint: "", rect: [16, 170, 386, 230], flags: [], actions: ["tap"], role: "listItem" },
    { id: 6, parent: 1, identifier: "", label: "", value: "", hint: "", rect: [0, 160, 402, 800], flags: ["hasImplicitScrolling"], actions: ["scrollUp", "scrollDown", "showOnScreen"], role: "list" },
    { id: 7, parent: 1, identifier: "", label: "Archived", value: "", hint: "", rect: [16, 240, 386, 280], flags: ["hasToggledState", "hasEnabledState"], actions: ["tap"], role: "none" },
    { id: 8, parent: 1, identifier: "", label: "Card", value: "", hint: "", rect: [16, 290, 200, 330], flags: ["hasCheckedState", "isInMutuallyExclusiveGroup", "isChecked", "hasEnabledState", "isEnabled"], actions: ["tap"], role: "none" },
    { id: 9, parent: 1, identifier: "", label: "Notify me", value: "", hint: "", rect: [16, 340, 200, 380], flags: ["hasCheckedState", "hasEnabledState", "isEnabled"], actions: ["tap"], role: "none" },
    { id: 10, parent: 1, identifier: "", label: "Upcoming", value: "", hint: "", rect: [0, 820, 134, 874], flags: ["isSelected", "hasSelectedState"], actions: ["tap"], role: "tab" },
    { id: 11, parent: 1, identifier: "", label: "Hidden", value: "", hint: "", rect: [0, 0, 10, 10], flags: ["isHidden"], actions: [], role: "none" },
    /* A dialog route scopes its page, and the dialog inside scopes and names it again: one surface. */
    { id: 12, parent: 0, identifier: "", label: "", value: "", hint: "", rect: [0, 0, 402, 874], flags: ["scopesRoute"], actions: [], role: "none", scope: "dialog", route: 5001 },
    { id: 17, parent: 12, identifier: "", label: "Delete trip?", value: "", hint: "", rect: [40, 300, 362, 500], flags: ["scopesRoute", "namesRoute"], actions: [], role: "alertDialog", scope: "dialog", route: 5001 },
    { id: 13, parent: 17, identifier: "", label: "Delete", value: "", hint: "", rect: [250, 440, 340, 480], flags: ["isButton", "hasEnabledState", "isEnabled"], actions: ["tap"], role: "none" },
    { id: 14, parent: 0, identifier: "", label: "Filters", value: "", hint: "", rect: [0, 500, 402, 874], flags: ["scopesRoute", "namesRoute"], actions: [], role: "none", scope: "sheet", route: 5002 },
    { id: 15, parent: 14, identifier: "", label: "Apply", value: "", hint: "", rect: [16, 800, 386, 848], flags: ["isButton", "hasEnabledState"], actions: ["tap"], role: "none" },
    /* A page route scopes the screen itself. */
    { id: 16, parent: 0, identifier: "", label: "", value: "", hint: "", rect: [0, 0, 402, 874], flags: ["scopesRoute"], actions: [], role: "none", scope: "page", route: 5000 },
  ],
};

test("the app's semantics nodes become the driver tree: roles, actions, boxes, marks and open surfaces", () => {
  const tree = flutterTree(RAW_TREE);
  assert.deepEqual(checkTree(tree), []);
  assert.equal(tree.route, "/trips");
  assert.deepEqual(tree.surfaces, [
    { role: "dialog", title: "Delete trip?" },
    { role: "sheet", title: "Filters" },
  ]);
  const byLabel = (label) => tree.nodes.find((node) => node.label === label);
  const pinned = tree.nodes.find((node) => node.tag === MARKS.pinned);
  assert.ok(pinned, "the pinned mark is a node's tag");
  assert.deepEqual(pinned.box, { x: 0, y: 0, w: 402, h: 874 });
  assert.equal(byLabel("Trips").role, "heading");
  assert.deepEqual(
    { ...byLabel("New trip"), surface: byLabel("New trip").surface },
    { id: "3", tag: "new-trip", role: "button", label: "New trip", value: null, hint: null, box: { x: 300, y: 60, w: 86, h: 40 }, actions: ["tap", "focus"], enabled: true, selected: false, focused: false, surface: null },
  );
  const search = byLabel("Search");
  assert.equal(search.role, "textbox");
  assert.equal(search.value, "Lis");
  assert.equal(search.hint, "Search trips");
  assert.equal(search.focused, true);
  assert.deepEqual(search.actions, ["tap", "setText", "focus", "key"]);
  assert.equal(byLabel("Lisbon, 3 nights").role, "button", "a tappable row with no role of its own presses like a button");
  const list = tree.nodes.find((node) => node.id === "6");
  assert.equal(list.role, "list");
  assert.deepEqual(list.actions, ["scroll"]);
  assert.equal(byLabel("Archived").role, "switch");
  assert.equal(byLabel("Archived").enabled, false);
  assert.equal(byLabel("Card").role, "radio");
  assert.equal(byLabel("Card").selected, true);
  assert.equal(byLabel("Notify me").role, "checkbox");
  assert.equal(byLabel("Notify me").selected, false);
  assert.equal(byLabel("Upcoming").role, "tab");
  assert.equal(byLabel("Upcoming").selected, true);
  assert.equal(byLabel("Hidden"), undefined, "a hidden node is left out");
  assert.equal(byLabel("Delete").surface, 0);
  assert.equal(byLabel("Apply").surface, 1);
  assert.equal(byLabel("Apply").enabled, false);
  assert.equal(tree.nodes.find((node) => node.id === "0"), undefined, "a node that says nothing and does nothing is left out");
  assert.equal(tree.nodes.find((node) => node.id === "16"), undefined, "a page's own route scope is the screen, not a surface");
});

test("a surface the app could not name is read from its semantics role, a dialog when it says nothing", () => {
  const tree = flutterTree({
    route: null,
    scale: 2,
    nodes: [
      { id: 1, parent: null, identifier: "", label: "Sure?", value: "", hint: "", rect: [0, 0, 100, 100], flags: ["scopesRoute"], actions: [], role: "alertDialog" },
      { id: 2, parent: null, identifier: "", label: "", value: "", hint: "", rect: [0, 0, 100, 100], flags: ["scopesRoute"], actions: [], role: "menu" },
      { id: 3, parent: null, identifier: "", label: "", value: "", hint: "", rect: [0, 0, 100, 100], flags: ["scopesRoute", "namesRoute"], actions: [], role: "none" },
    ],
  });
  assert.deepEqual(tree.surfaces, [{ role: "alert", title: "Sure?" }, { role: "menu", title: null }, { role: "dialog", title: null }]);
  assert.equal(tree.route, null);
});

test("tree() asks the app and hands back the driver tree", async () => {
  const vm = await fakeVm({ answers: { [EXTENSIONS.tree]: () => RAW_TREE } });
  try {
    const root = project("tree", { vmService: vm.http });
    const driver = createFlutterDriver({ root, ...quick });
    const tree = await driver.tree();
    assert.deepEqual(tree, flutterTree(RAW_TREE));
    await driver.close();
  } finally {
    await vm.close();
  }
});

/* ------------------------------------------------------------------ acting */

test("each driver action is the Flutter semantics action the app performs", () => {
  assert.deepEqual(semanticsActionOf({ action: "tap" }), { action: "tap" });
  assert.deepEqual(semanticsActionOf({ action: "setText", text: "Lisbon" }), { action: "setText", text: "Lisbon" });
  assert.deepEqual(semanticsActionOf({ action: "setText" }), { action: "setText", text: "" });
  assert.deepEqual(semanticsActionOf({ action: "focus" }), { action: "focus" });
  assert.deepEqual(semanticsActionOf({ action: "scroll" }), { action: "showOnScreen" });
  /* Flutter names a scroll by where the content moves: one page further down the list moves the content up. */
  assert.deepEqual(semanticsActionOf({ action: "scroll", text: "down" }), { action: "scrollUp" });
  assert.deepEqual(semanticsActionOf({ action: "scroll", text: "up" }), { action: "scrollDown" });
  assert.deepEqual(semanticsActionOf({ action: "key", text: "Enter" }), { action: "key", text: "Enter" });
  assert.deepEqual(semanticsActionOf({ action: "key", text: "Tab" }), { action: "key", text: "Tab" });
  assert.match(semanticsActionOf({ action: "key", text: "F5" }).why, /presses only Enter and Tab/);
  assert.match(semanticsActionOf({ action: "scroll", text: "sideways" }).why, /scrolls "down" or "up"/);
  assert.match(semanticsActionOf({ action: "swipe" }).why, /no action "swipe"/);
});

test("act sends the node's id and the semantics action; a key with no node goes to whatever has the focus", async () => {
  const vm = await fakeVm({ answers: { [EXTENSIONS.act]: (params) => (params.id === "99" ? { ok: false, why: "node 99 is not on the screen" } : { ok: true }) } });
  try {
    const root = project("act", { vmService: vm.http });
    const driver = createFlutterDriver({ root, ...quick });
    assert.deepEqual(await driver.act({ node: { id: "3" }, action: "tap" }), { ok: true });
    assert.deepEqual(await driver.act({ node: { id: "4" }, action: "setText", text: "Porto" }), { ok: true });
    assert.deepEqual(await driver.act({ node: { id: "6" }, action: "scroll", text: "down" }), { ok: true });
    assert.deepEqual(await driver.act({ action: "key", text: "Enter" }), { ok: true });
    assert.deepEqual(await driver.act({ node: { id: "99" }, action: "tap" }), { ok: false, why: "node 99 is not on the screen" });
    const refused = await driver.act({ node: { id: "3" }, action: "key", text: "Escape" });
    assert.equal(refused.ok, false);
    const sent = vm.calls.filter((one) => one.method === EXTENSIONS.act).map(({ params: { isolateId, ...rest } }) => rest);
    assert.deepEqual(sent, [
      { id: "3", action: "tap" },
      { id: "4", action: "setText", text: "Porto" },
      { id: "6", action: "scrollUp" },
      { action: "key", text: "Enter" },
      { id: "99", action: "tap" },
    ]);
    await driver.close();
  } finally {
    await vm.close();
  }
});

/* ------------------------------------------------------------------ idle */

test("idle comes back as soon as the app says no frame is scheduled, else after the time given", async () => {
  let busyFor = 3;
  const vm = await fakeVm({ answers: { [EXTENSIONS.where]: (_, v) => v.where({ idle: busyFor-- <= 0 }) } });
  try {
    const root = project("idle", { vmService: vm.http });
    const clock = fakeClock();
    const driver = createFlutterDriver({ root, ...quick, clock });
    assert.deepEqual(await driver.idle({ ms: 5_000 }), { ok: true, idle: true });
    assert.equal(vm.calls.filter((one) => one.method === EXTENSIONS.where).length, 4);
    assert.ok(clock.now() < 5_000);
    busyFor = Infinity;
    const started = clock.now();
    assert.deepEqual(await driver.idle({ ms: 1_000 }), { ok: true, idle: false });
    assert.ok(clock.now() - started >= 1_000);
    await driver.close();
  } finally {
    await vm.close();
  }
});

/* ------------------------------------------------------------------ hot reload and hot restart by signal */

test("reload sends SIGUSR1 to the flutter run process and waits until the app has reassembled", async () => {
  /* The app takes the reload a few readings after the signal, as a real one takes a moment to compile and reassemble. */
  let readsLeft = null;
  const vm = await fakeVm({
    answers: {
      [EXTENSIONS.where]: (_, v) => {
        if (readsLeft !== null && --readsLeft === 0) v.reassembled += 1;
        return v.where();
      },
    },
  });
  try {
    const root = project("reload", { vmService: vm.http, pid: 4242 });
    const signals = [];
    const signal = (pid, name) => {
      signals.push([pid, name]);
      if (name === "SIGUSR1") readsLeft = 3;
    };
    const driver = createFlutterDriver({ root, ...quick, signal });
    assert.deepEqual(await driver.reload(), { ok: true });
    assert.deepEqual(signals, [[4242, 0], [4242, "SIGUSR1"]]);
    await driver.close();
  } finally {
    await vm.close();
  }
});

test("a reload the app never takes says where to look", async () => {
  const vm = await fakeVm({ answers: { [EXTENSIONS.where]: (_, v) => v.where() } });
  try {
    const root = project("reload-stuck", { vmService: vm.http, pid: 4242 });
    const driver = createFlutterDriver({ root, ...quick, reloadLimitMs: 2_000, signal: () => {} });
    const reloaded = await driver.reload();
    assert.equal(reloaded.ok, false);
    assert.match(reloaded.why, /did not reload within 2 s: the terminal running flutter run shows why \(a compile error\)/);
    await driver.close();
  } finally {
    await vm.close();
  }
});

test("reload and restart without a running flutter run say so with the command", async () => {
  const vm = await fakeVm({ answers: { [EXTENSIONS.where]: (_, v) => v.where() } });
  try {
    const noPid = project("no-pid", { vmService: vm.http });
    const driver = createFlutterDriver({ root: noPid, ...quick, signal: () => {} });
    const reloaded = await driver.reload();
    assert.equal(reloaded.ok, false);
    assert.match(reloaded.why, /no design-canvas\/rounds\/flutter\.pid: start the app with --pid-file.*flutter run -d/s);
    await driver.close();

    const gone = project("gone-pid", { vmService: vm.http, pid: 777 });
    const later = createFlutterDriver({
      root: gone,
      ...quick,
      signal: (pid, name) => {
        if (name === 0) throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
      },
    });
    const restarted = await later.restart();
    assert.equal(restarted.ok, false);
    assert.match(restarted.why, /process 777 in design-canvas\/rounds\/flutter\.pid is not running/);
    await later.close();
  } finally {
    await vm.close();
  }
});

test("restart sends SIGUSR2 and follows the app to its new isolate", async () => {
  /* The old isolate answers a few more readings after the signal, then the app starts again on a new one. */
  let readsLeft = null;
  const vm = await fakeVm({
    answers: {
      [EXTENSIONS.where]: (_, v) => {
        const now = v.where();
        if (readsLeft !== null && --readsLeft === 0) {
          v.isolates = [{ id: "isolates/7", name: "main", extensions: Object.values(EXTENSIONS) }];
          v.session = "s2";
        }
        return now;
      },
      [EXTENSIONS.tree]: () => RAW_TREE,
    },
  });
  try {
    const root = project("restart", { vmService: vm.http, pid: 31 });
    const signal = (pid, name) => {
      if (name === "SIGUSR2") readsLeft = 2;
    };
    const driver = createFlutterDriver({ root, ...quick, signal });
    await driver.prepare();
    assert.equal(driver.isolateId(), "isolates/1");
    assert.deepEqual(await driver.restart(), { ok: true });
    assert.equal(driver.isolateId(), "isolates/7");
    const tree = await driver.tree();
    assert.equal(tree.route, "/trips");
    assert.equal(vm.calls.filter((one) => one.method === EXTENSIONS.tree).at(-1).params.isolateId, "isolates/7");
    await driver.close();
  } finally {
    await vm.close();
  }
});

test("an isolate that went away under a call (a restart from the terminal) is found again once", async () => {
  const vm = await fakeVm({ answers: { [EXTENSIONS.tree]: () => RAW_TREE } });
  try {
    const root = project("isolate-gone", { vmService: vm.http });
    const driver = createFlutterDriver({ root, ...quick });
    await driver.prepare();
    vm.isolates = [{ id: "isolates/8", name: "main", extensions: Object.values(EXTENSIONS) }];
    const tree = await driver.tree();
    assert.equal(tree.route, "/trips");
    assert.equal(driver.isolateId(), "isolates/8");
    await driver.close();
  } finally {
    await vm.close();
  }
});

/* ------------------------------------------------------------------ what the screen drew */

/** What the app's `drew` extension answers: each project widget instance and each raw control the project's code created. */
const RAW_DREW = {
  scale: 3,
  items: [
    { name: "TripsScreen", at: "lib/screens/trips_screen.dart:12", defined: "lib/screens/trips_screen.dart", rect: [0, 0, 402, 874], props: {}, root: null, in: null },
    { name: "AppButton", at: "lib/screens/trips_screen.dart:40", defined: "lib/widgets/app_button.dart", rect: [300, 60, 386, 100], props: { variant: "primary", label: "New trip" }, root: "button", in: null, by: "TripsScreen" },
    { name: "AppButton", at: "lib/screens/trips_screen.dart:41", defined: "lib/widgets/app_button.dart", rect: [16, 800, 386, 848], props: { variant: "primary", label: "Apply" }, root: "button", in: null, by: "TripsScreen" },
    { name: "AppButton", at: "lib/screens/trips_screen.dart:52", defined: "lib/widgets/app_button.dart", rect: [16, 740, 386, 788], props: { variant: "ghost", label: "Clear" }, root: "button", in: null, by: "TripsScreen" },
    { name: "StatusBadge", at: "lib/widgets/trip_card.dart:20", defined: "lib/widgets/status_badge.dart", rect: [320, 180, 380, 200], props: { status: "booked" }, root: null, in: null, by: "TripCard" },
  ],
  raw: [
    { type: "ElevatedButton", at: "lib/screens/trips_screen.dart:60", rect: [16, 600, 200, 640], by: "TripsScreen" },
    { type: "TextField", at: "lib/screens/trips_screen.dart:30", rect: [16, 110, 386, 158], by: "TripsScreen" },
    { type: "ElevatedButton", at: "lib/widgets/app_button.dart:30", rect: [300, 60, 386, 100], by: "AppButton" },
  ],
};

test("the app's drawn widgets become the shot's drew record, in picture pixels, with what the screen handed each", () => {
  const drawn = drewOf(RAW_DREW, {});
  const button = drawn.drew.AppButton;
  assert.equal(button.file, "lib/widgets/app_button.dart", "a part's file is where it is defined, read from the app when no index says");
  assert.equal(button.root, "button");
  assert.deepEqual(button.by, ["TripsScreen"]);
  assert.deepEqual(button.boxes, [
    { x: 900, y: 180, w: 258, h: 120 },
    { x: 48, y: 2220, w: 1110, h: 144 },
    { x: 48, y: 2400, w: 1110, h: 144 },
  ]);
  /* Biggest instance first, as the web's record keeps them. */
  assert.deepEqual(button.v, [
    { p: { variant: "primary", label: "Apply" }, n: 1, b: { x: 48, y: 2400, w: 1110, h: 144 } },
    { p: { variant: "ghost", label: "Clear" }, n: 1, b: { x: 48, y: 2220, w: 1110, h: 144 } },
    { p: { variant: "primary", label: "New trip" }, n: 1, b: { x: 900, y: 180, w: 258, h: 120 } },
  ]);
  assert.equal(drawn.drew.StatusBadge.file, "lib/widgets/status_badge.dart");
  /* As on the web, parts and copies are measured only once a Design System has sets to look for. */
  assert.equal(drawn.parts, undefined);
  assert.equal(drawn.copies, undefined);
});

test("with the Design System's names, the parts on screen are named by set and files come from the source index", () => {
  const names = {
    project: ["TripsScreen", "AppButton", "StatusBadge", "TripCard"],
    fileOf: { AppButton: ["lib/ui/app_button.dart"], StatusBadge: ["lib/ui/status_badge.dart"], TripsScreen: ["lib/screens/trips_screen.dart"] },
    parts: { AppButton: ["app-button"], StatusBadge: ["status-badge"] },
    jobs: { "app-button": "button", "status-badge": "pill or badge" },
  };
  const drawn = drewOf(RAW_DREW, { names });
  assert.equal(drawn.drew.AppButton.file, "lib/ui/app_button.dart");
  assert.deepEqual(drawn.parts["app-button"], [
    { x: 900, y: 180, w: 258, h: 120 },
    { x: 48, y: 2220, w: 1110, h: 144 },
    { x: 48, y: 2400, w: 1110, h: 144 },
  ]);
  assert.deepEqual(drawn.parts["status-badge"], [{ x: 960, y: 540, w: 180, h: 60 }]);
  /* A raw control written by screen code is a copy; the one the button part draws is how that part is built. */
  assert.deepEqual(drawn.copies, {
    button: [{ x: 48, y: 1800, w: 552, h: 120, by: "TripsScreen" }],
    "text field": [{ x: 48, y: 330, w: 1110, h: 144, by: "TripsScreen" }],
  });
});

test("the raw controls a copy is read from are named once, by job", () => {
  assert.equal(RAW_WIDGETS.ElevatedButton, "button");
  assert.equal(RAW_WIDGETS.TextField, "text field");
  assert.equal(RAW_WIDGETS.TextFormField, "text field");
  assert.equal(RAW_WIDGETS.DropdownButton, "select");
  assert.equal(RAW_WIDGETS.AlertDialog, "dialog");
  assert.equal(RAW_WIDGETS.DataTable, "table");
});

test("drew() sends the project root, the names and the raw controls, and shapes the answer", async () => {
  const vm = await fakeVm({ answers: { [EXTENSIONS.drew]: () => RAW_DREW } });
  try {
    const root = project("drew", { vmService: vm.http });
    const names = { project: ["AppButton"], fileOf: { AppButton: ["lib/ui/app_button.dart"] }, parts: {} };
    const driver = createFlutterDriver({ root, names, ...quick });
    const drawn = await driver.drew();
    assert.deepEqual(drawn, drewOf(RAW_DREW, { names }));
    const call = vm.calls.find((one) => one.method === EXTENSIONS.drew);
    assert.equal(call.params.root, root);
    assert.deepEqual(JSON.parse(call.params.names), ["AppButton"]);
    assert.deepEqual(JSON.parse(call.params.raw), RAW_WIDGETS);
    await driver.close();
  } finally {
    await vm.close();
  }
});

/* ------------------------------------------------------------------ a part drawn alone */

test("renderPart asks the app for one variant in one column and returns the picture with its scale", async () => {
  const png = readFileSync(path.join(HERE, "fixtures", "device-records", "shot.png"));
  const vm = await fakeVm({
    answers: {
      [EXTENSIONS.part]: (params) =>
        params.state === "hover" ? { missing: "a phone has no hover" } : { png: png.toString("base64"), scale: 2 },
    },
  });
  try {
    const root = project("part", { vmService: vm.http });
    const specimen = { "app-button": { name: "AppButton", variants: { primary: { variant: "primary", label: "Save" } } } };
    const driver = createFlutterDriver({ root, specimen, ...quick });
    const got = await driver.renderPart({ set: "app-button", cell: "variants/primary/disabled", state: "disabled" });
    assert.ok(Buffer.isBuffer(got.png));
    assert.deepEqual(got.png, png);
    assert.equal(got.scale, 2);
    const call = vm.calls.find((one) => one.method === EXTENSIONS.part);
    assert.deepEqual(
      { ...call.params, isolateId: undefined },
      { isolateId: undefined, set: "app-button", variant: "primary", state: "disabled", name: "AppButton", props: JSON.stringify({ variant: "primary", label: "Save" }), scale: "2" },
    );
    assert.equal(await driver.renderPart({ set: "app-button", cell: "variants/primary/hover", state: "hover" }), null, "a column the part cannot show is no picture");
    await driver.close();
  } finally {
    await vm.close();
  }
});

test("renderPart without a specimen entry still asks the app, which may know the variant from its own registry", async () => {
  const vm = await fakeVm({ answers: { [EXTENSIONS.part]: () => ({ $error: { code: -32000, message: "Server error", data: { details: "no widget kept for app-button/primary" } } }) } });
  try {
    const root = project("part-unknown", { vmService: vm.http });
    const driver = createFlutterDriver({ root, ...quick });
    await assert.rejects(() => driver.renderPart({ set: "app-button", cell: "variants/primary/default", state: "default" }), /no widget kept for app-button\/primary/);
    const call = vm.calls.find((one) => one.method === EXTENSIONS.part);
    assert.equal(call.params.name, undefined);
    assert.equal(call.params.variant, "primary");
    await assert.rejects(() => driver.renderPart({ set: "app-button", cell: "primary", state: "default" }), /cell "primary" is not variants\/<variant>\/<column>/);
    await driver.close();
  } finally {
    await vm.close();
  }
});

/* ------------------------------------------------------------------ the in-app files agree with the driver */

const dartFile = (name) => readFileSync(path.join(STUBS, name), "utf8");

test("the in-app file registers every extension the driver calls, and no other", () => {
  const text = dartFile("design_canvas.dart");
  const registered = [...text.matchAll(/'(ext\.designCanvas\.\w+)'/g)].map((found) => found[1]);
  assert.deepEqual([...new Set(registered)].sort(), Object.values(EXTENSIONS).sort());
  assert.match(text, /registerExtension\(/);
});

test("the in-app file writes the contract's mark words", () => {
  const text = dartFile("design_canvas.dart");
  assert.ok(text.includes(`'${MARKS.pinned}'`), MARKS.pinned);
  assert.ok(text.includes(`'${MARKS.pinnedUnknown}'`), MARKS.pinnedUnknown);
  assert.ok(text.includes(`'${MARKS.systemReady}'`), MARKS.systemReady);
  assert.ok(text.includes("'explore-state:$"), "explore-state:<key>:<state>");
  assert.ok(text.includes("'canvas-cell:$"), "canvas-cell:<set>/<variant>/<state>");
  for (const word of ["HttpOverrides", "CanvasSlot", "debugIsWidgetLocalCreation", "ensureSemantics", "toImage", "wrapWithDefaultView"])
    assert.ok(text.includes(word), word);
});

test("the canvas entrypoint installs the canvas before the app's own main runs", () => {
  const text = dartFile("canvas_main.dart");
  assert.match(text, /import 'package:__APP_PACKAGE__\/main\.dart' as app;/);
  assert.match(text, /import 'design_canvas\.dart';/);
  const install = text.indexOf("DesignCanvas.install(");
  const appMain = text.indexOf("app.main()");
  assert.ok(install > 0 && appMain > install, "DesignCanvas.install comes before app.main()");
});
