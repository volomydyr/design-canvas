/**
 * On a phone or tablet, a frame's Open replays its presses with the app's own save guard on, then gives the app back: the guard is
 * released once the presses are done, so the landed app saves for the person, as a web Open's page does after its hand-over.
 *
 *   1. The canvas server asks the driver for the release after the presses, with the Open's press, and never for an Open with no
 *      presses; a release the app does not take is said on the Open page, in words.
 *   2. iPhone: the xcuitest driver posts the release inside the simulator (a Darwin notification named for the Open's press), and
 *      the canvas's Swift part, built for the Mac with Xcode's Swift, lets saves through after it and only after its own press's.
 *   3. Flutter: the driver calls the in-app part's release extension.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { SKILL, TOOL } from "./skill-tools.mjs";

const made = [];
const scratch = (name) => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), `open-release-${name}-`)));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ 1. the canvas server asks for the release */

const SHOP = {
  title: "Shop",
  note: "n",
  viewport: { w: 402, h: 874 },
  flows: [{ id: "f", title: "F", screens: [{ id: "home", label: "Home", route: "/" }, { id: "home-filter", label: "Filter", route: "/", steps: [{ click: "Filter" }] }], edges: [] }],
};
const node = (id, role, label) => ({ id, tag: null, role, label, value: null, hint: null, box: { x: 16, y: 60, w: 120, h: 40 }, actions: role === "button" ? ["tap"] : [], enabled: true, selected: false, focused: false, surface: null });
const HOME = { route: "/", surfaces: [], nodes: [node("h", "heading", "Products"), node("f", "button", "Filter")] };
const FILTER = { route: "/", surfaces: [{ role: "sheet", title: "Filter" }], nodes: [...HOME.nodes, node("a", "button", "Apply")] };

async function deviceCanvas({ release = null } = {}) {
  const root = scratch("device");
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ shop: SHOP })};\n`);
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ platform: "ios", simulator: { driver: "xcuitest" }, backendSafe: true }));
  const phone = { id: "PHONE-1", name: "iPhone 17 Pro", booted: true };
  const device = {
    platform: "ios",
    pick: async () => ({ ok: true, device: { ...phone }, devices: [{ ...phone }] }),
    shown: async () => [],
    at: () => device,
    window: async () => ({ ok: true }),
    front: async () => ({ ok: true }),
  };
  const drivers = [];
  const { canvasApp } = await import(pathToFileURL(path.join(TOOL, "server", "app.mjs")).href);
  const app = await canvasApp({
    projectRoot: root,
    deviceTools: {
      deviceFor: () => device,
      openDriver: async () => {
        const driver = createFakeDriver({ states: { home: HOME, filter: FILTER }, routes: { "/": "home" }, on: [{ in: "home", node: "Filter", action: "tap", go: "filter" }] });
        if (release) driver.release = release;
        drivers.push(driver);
        return driver;
      },
      openInSimulator: async () => ({ ok: true }),
      simulatorIcon: async () => null,
      clock: fakeClock(),
    },
  });
  const press = async (to) => {
    const log = console.log;
    console.log = () => {};
    try {
      return await (
        await app.answer(new Request(`http://localhost:4100/api/design-canvas/open-in-simulator?to=${encodeURIComponent(to)}`, { method: "POST", headers: { host: "localhost:4100", origin: "http://localhost:4100" } }))
      ).json();
    } finally {
      console.log = log;
    }
  };
  return { app, drivers, press };
}

test("after a frame's presses the canvas server releases the app's save guard, with the Open's press; an Open with nothing to press needs none", async () => {
  const one = await deviceCanvas();
  try {
    assert.equal((await one.press("/?design-canvas-open=shop~home-filter")).ok, true);
    const ops = one.drivers[0].calls.map((call) => call.op);
    assert.ok(ops.includes("release"), `the guard is released: ${ops.join(", ")}`);
    assert.ok(ops.lastIndexOf("act") < ops.indexOf("release"), "after the last press, never before");
    const opened = one.drivers[0].calls.find((call) => call.op === "open");
    assert.equal(one.drivers[0].calls.find((call) => call.op === "release").press, opened.press, "the release names the Open's own press");
    assert.equal((await one.press("/?design-canvas-open=shop~home")).ok, true);
    assert.equal(one.drivers[1].calls.some((call) => call.op === "release"), false, "nothing was pressed under the guard, so nothing is released");
  } finally {
    one.app.stop();
  }
});

test("a release the app does not take is said on the Open, which still lands", async () => {
  const one = await deviceCanvas({ release: async () => ({ ok: false, why: "the app's canvas part is older than these tools" }) });
  try {
    const answer = await one.press("/?design-canvas-open=shop~home-filter");
    assert.equal(answer.ok, true, "the screen is open");
    assert.match(answer.note ?? "", /still holds|saves/i, "the person is told the app still holds its saves");
    const { openPage } = await import(pathToFileURL(path.join(TOOL, "server", "simulator.mjs")).href);
    assert.match(openPage({ asked: "/", label: "Filter", icon: null, device: "ios" }), /result\.note/, "the Open page shows the note");
  } finally {
    one.app.stop();
  }
});

/* ------------------------------------------------------------------ 2. iPhone */

test("the xcuitest driver releases the app by a Darwin notification inside the simulator, named for the Open's press", async () => {
  const { createXcuitestDriver } = await import(pathToFileURL(path.join(TOOL, "drivers", "xcuitest.mjs")).href);
  const { releaseNotice } = await import(pathToFileURL(path.join(TOOL, "drivers", "contract.mjs")).href);
  const said = [];
  const device = { on: async (verb, args) => (said.push([verb, args]), { ok: true, stdout: "" }), target: async () => ({ ok: true, id: "PHONE-1" }) };
  const driver = createXcuitestDriver({ device, settings: { simulator: { app: "com.example.shop" } }, runnerPort: 1 });
  assert.deepEqual(await driver.release({ press: "1731700000000" }), { ok: true });
  assert.deepEqual(said, [[["spawn"], ["notifyutil", "-p", releaseNotice("1731700000000")]]]);
  assert.equal(releaseNotice("12"), "design-canvas.release.12");
  const refused = createXcuitestDriver({ device: { ...device, on: async () => ({ ok: false, why: "no such process" }) }, settings: { simulator: { app: "com.example.shop" } }, runnerPort: 1 });
  assert.equal((await refused.release({ press: "1" })).ok, false);
});

const swiftc = spawnSync("xcrun", ["--find", "swiftc"], { encoding: "utf8" });
const NO_XCODE = swiftc.status === 0 ? false : "Xcode's Swift compiler is not on this Mac (xcrun --find swiftc)";

const HARNESS = String.raw`
import Foundation

DesignCanvasNetwork.install()
let session = URLSession(configuration: .ephemeral)
while let line = readLine() {
  let parts = line.split(separator: " ")
  guard parts.count == 2, parts[0] == "post", let url = URL(string: String(parts[1])) else { continue }
  var request = URLRequest(url: url)
  request.httpMethod = "POST"
  request.httpBody = Data("{}".utf8)
  let done = DispatchSemaphore(value: 0)
  nonisolated(unsafe) var outcome = "none"
  session.dataTask(with: request) { _, response, error in
    outcome = error != nil ? "aborted" : "status \((response as? HTTPURLResponse)?.statusCode ?? 0)"
    done.signal()
  }.resume()
  done.wait()
  print(outcome)
  fflush(stdout)
}
`;

test("the Swift part holds saves from the launch on, and lets them through once its own press's release is posted", { skip: NO_XCODE, timeout: 600_000 }, async () => {
  const dir = scratch("swift");
  writeFileSync(path.join(dir, "main.swift"), HARNESS);
  const bin = path.join(dir, "harness");
  const built = spawnSync("xcrun", ["swiftc", "-swift-version", "6", "-o", bin, path.join(SKILL, "stubs", "ios", "DesignCanvas.swift"), path.join(dir, "main.swift")], { encoding: "utf8", timeout: 300_000 });
  assert.equal(built.status, 0, built.stderr);
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    res.writeHead(200).end("{}");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${server.address().port}/api/save`;
  const press = String(Date.now());
  const child = spawn(bin, ["-designCanvasAddress", "/", "-designCanvasPress", press], { env: { ...process.env, DESIGN_CANVAS_NETWORK: "[]" } });
  const lines = [];
  let waiting = null;
  child.stdout.on("data", (chunk) => {
    for (const one of String(chunk).split("\n").filter(Boolean)) {
      lines.push(one);
      waiting?.();
    }
  });
  const post = (n) =>
    new Promise((done) => {
      waiting = () => lines.length >= n && done(lines[n - 1]);
      child.stdin.write(`post ${url}\n`);
    });
  const notify = (name) => spawnSync("notifyutil", ["-p", name], { encoding: "utf8" });
  try {
    assert.equal(await post(1), "aborted", "launched by the canvas, a save is held");
    notify(`design-canvas.release.${Number(press) + 1}`);
    await new Promise((done) => setTimeout(done, 400));
    assert.equal(await post(2), "aborted", "another Open's release changes nothing");
    notify(`design-canvas.release.${press}`);
    await new Promise((done) => setTimeout(done, 400));
    assert.equal(await post(3), "status 200", "after its own release the app saves for the person");
    assert.deepEqual(seen, ["POST /api/save"]);
  } finally {
    child.kill();
    server.close();
  }
});

/* ------------------------------------------------------------------ 3. Flutter */

/** A VM service that answers in memory, over the WebSocket shape the driver uses. */
function fakeVmSocket(calls) {
  return class extends EventTarget {
    constructor() {
      super();
      setTimeout(() => this.dispatchEvent(new Event("open")), 0);
    }
    send(text) {
      const request = JSON.parse(text);
      calls.push(request.method);
      const result =
        request.method === "getVM"
          ? { type: "VM", isolates: [{ type: "@Isolate", id: "isolates/1", name: "main" }] }
          : request.method === "getIsolate"
            ? { type: "Isolate", id: "isolates/1", extensionRPCs: ["ext.designCanvas.open", "ext.designCanvas.release"] }
            : { type: "_extensionType", method: request.method, ok: true };
      setTimeout(() => this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify({ jsonrpc: "2.0", id: request.id, result }) })), 0);
    }
    close() {}
  };
}

test("the Flutter driver releases the app through the in-app part's release extension", async () => {
  const { createFlutterDriver, EXTENSIONS } = await import(pathToFileURL(path.join(TOOL, "drivers", "flutter.mjs")).href);
  const root = scratch("flutter");
  mkdirSync(path.join(root, "design-canvas", "rounds"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "rounds", "vm-service.txt"), "http://127.0.0.1:1/AbC=/\n");
  const calls = [];
  const driver = createFlutterDriver({ root, WebSocket: fakeVmSocket(calls), clock: fakeClock(), callTimeoutMs: 2000, connectLimitMs: 2000 });
  assert.equal(EXTENSIONS.release, "ext.designCanvas.release");
  assert.equal((await driver.release({ press: "7" })).ok, true);
  assert.ok(calls.includes("ext.designCanvas.release"), calls.join(", "));
  await driver.close();
});
