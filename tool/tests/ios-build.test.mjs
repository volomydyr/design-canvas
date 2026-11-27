/**
 * The iPhone app's runtime and build: `stubs/ios/DesignCanvas.swift` (the canvas's one Swift file inside the app), its two
 * starters, `tool/ios/build.mjs` (the Debug build into design-canvas/.build/ios, its stamp, the install) and
 * `tool/ios/sandbox.mjs` (the app's data copied aside and put back).
 *
 * Three layers, each skipped with its reason when the Mac cannot run it:
 *   - always: the build's command, staleness, stamp, error reading and install, and the sandbox, against stand-in commands
 *   - with Xcode: the Swift address parser field by field against `parseCanvasAddress`, the network rules in a Mac build of
 *     the runtime against a local server (a session made from its own configuration included), and the runtime with both
 *     starters and sample generated files type-checked for the iPhone simulator in Swift 5, Swift 6 and Swift 6 with the main
 *     actor as the default isolation
 *   - with CANVAS_IOS_E2E=1: a small SwiftUI app built and installed on the canvas's own simulator ("Design Canvas iPhone 17
 *     Pro", created once when missing): the network rules seen by a custom-configuration session, the data container put back
 *     after a run changed it, and the overlay windows showing the specimen, an option page and a slotted option over the app
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { decodePng } from "../device-look.mjs";
import { deviceFor, runCommand } from "../device/index.mjs";
import { launchInputs, parseCanvasAddress } from "../drivers/contract.mjs";
import { buildApp, buildPaths, compileErrors, installApp, prepareApp, readStamp, sourceState, staleWhy, xcodebuildArgs } from "../ios/build.mjs";
import { hasSnapshot, restoreData, sandboxPaths, snapshotData } from "../ios/sandbox.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const RUNTIME = path.join(SKILL, "stubs", "ios", "DesignCanvas.swift");
const STATES = path.join(SKILL, "stubs", "ios", "states.starter.swift");
const ROUTES = path.join(SKILL, "stubs", "ios", "routes.starter.swift");
const UDID = "9F3C924F-1ED9-48D0-928B-546CAFD6FAEB";
const scratch = [];
const scratchDir = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `canvas-ios-${name}-`));
  scratch.push(dir);
  return dir;
};
after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});
const write = (file, text) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const ago = (file, seconds) => {
  const at = new Date(Date.now() - seconds * 1000);
  utimesSync(file, at, at);
};

/* ------------------------------------------------------------------ build.mjs, against stand-in commands */

/** A small Xcode project on disk: sources, an asset, a synchronized folder with the canvas's per-file links, Xcode's own noise. */
function shopProject() {
  const root = scratchDir("shop");
  write(path.join(root, "Shop.xcodeproj", "project.pbxproj"), "// project\n");
  write(path.join(root, "Shop.xcodeproj", "xcuserdata", "me.xcuserdatad", "UserInterfaceState.xcuserstate"), "noise");
  write(path.join(root, "Shop", "App.swift"), "@main struct ShopApp {}\n");
  write(path.join(root, "Shop", "Assets.xcassets", "AppIcon.appiconset", "Contents.json"), "{}\n");
  write(path.join(root, "Shop", "Info.plist"), "<plist/>\n");
  write(path.join(root, "README.md"), "# Shop\n");
  write(path.join(root, "design-canvas", "ios", "DesignCanvas.swift"), "// runtime\n");
  write(path.join(root, "design-canvas", "project", "states.swift"), "// states\n");
  write(path.join(root, "design-canvas", "project", "explore", "checkout", "summary", "1-compact.swift"), "// option\n");
  write(path.join(root, "design-canvas", "shots", "main", "a.png"), "png");
  write(path.join(root, "design-canvas", ".build", "ios", "Build", "Intermediates.noindex", "x.swift"), "// derived");
  mkdirSync(path.join(root, "Shop", "DesignCanvas"), { recursive: true });
  symlinkSync(path.join(root, "design-canvas", "ios", "DesignCanvas.swift"), path.join(root, "Shop", "DesignCanvas", "DesignCanvas.swift"));
  symlinkSync(path.join(root, "design-canvas", "project", "explore", "checkout", "summary", "1-compact.swift"), path.join(root, "Shop", "DesignCanvas", "1-compact.swift"));
  for (const file of ["Shop/App.swift", "Shop/Info.plist", "Shop.xcodeproj/project.pbxproj", "design-canvas/ios/DesignCanvas.swift", "design-canvas/project/states.swift", "design-canvas/project/explore/checkout/summary/1-compact.swift"])
    ago(path.join(root, file), 600);
  return root;
}
const xcodeOf = (root, more = {}) => ({ project: path.join(root, "Shop.xcodeproj"), workspace: null, scheme: "Shop", appFolder: path.join(root, "Shop"), urlScheme: null, ...more });
const settingsOf = (root, more = {}) => ({ xcode: xcodeOf(root), simulator: { bundleId: "dev.example.shop", device: UDID }, ...more });

/** Stand-in commands for the build: `xcodebuild -version`, the build (which leaves an .app behind), `plutil`. */
function fakeRun({ log = "** BUILD SUCCEEDED **\n", ok = true, bundleId = "dev.example.shop", apps = ["Shop"], version = "27B52" } = {}) {
  const calls = [];
  const run = async (file, args) => {
    calls.push([file, ...args]);
    if (file === "xcodebuild" && args[0] === "-version") return { ok: true, code: 0, stdout: `Xcode 27.2\nBuild version ${version}\n`, stderr: "" };
    if (file === "xcodebuild" && args.includes("build")) {
      const derived = args[args.indexOf("-derivedDataPath") + 1];
      if (ok) for (const name of apps) write(path.join(derived, "Build", "Products", "Debug-iphonesimulator", `${name}.app`, "Info.plist"), "plist");
      return { ok, code: ok ? 0 : 65, stdout: log, stderr: ok ? "" : "** BUILD FAILED **\n" };
    }
    if (file === "plutil") {
      const app = path.basename(path.dirname(args.at(-1)), ".app");
      return { ok: true, code: 0, stdout: `${app === "Shop" ? bundleId : `dev.example.${app.toLowerCase()}`}\n`, stderr: "" };
    }
    return { ok: false, code: 127, stdout: "", stderr: `unexpected ${file}` };
  };
  run.calls = calls;
  run.builds = () => calls.filter((one) => one[0] === "xcodebuild" && one.includes("build")).length;
  return run;
}

/** A device that records installs and answers whether the app is on the phone. */
function fakeDevice({ installed = false } = {}) {
  const calls = [];
  let onPhone = installed;
  return {
    calls,
    async target() {
      return { ok: true, id: UDID };
    },
    async install(file) {
      calls.push(["install", file]);
      onPhone = true;
      return { ok: true };
    },
    async on(verb, args) {
      calls.push([...verb, ...args]);
      if (verb[0] === "get_app_container") return onPhone ? { ok: true, stdout: "/apps/Shop.app\n" } : { ok: false, why: "No such file or directory" };
      return { ok: false, why: "unexpected" };
    },
    remove() {
      onPhone = false;
    },
  };
}

test("the build command: Debug, the scheme, the canvas's own derived data, one destination; a workspace when the settings name one", () => {
  const root = "/work/shop";
  const derived = buildPaths(root).dir;
  assert.equal(derived, "/work/shop/design-canvas/.build/ios");
  assert.deepEqual(xcodebuildArgs(xcodeOf(root), { udid: UDID, derivedData: derived }), [
    "build",
    "-project",
    "/work/shop/Shop.xcodeproj",
    "-scheme",
    "Shop",
    "-configuration",
    "Debug",
    "-destination",
    `id=${UDID}`,
    "-derivedDataPath",
    derived,
    "-skipMacroValidation",
    "-skipPackagePluginValidation",
    "COMPILER_INDEX_STORE_ENABLE=NO",
  ]);
  const workspace = xcodebuildArgs(xcodeOf(root, { project: null, workspace: "/work/shop/Shop.xcworkspace" }), { derivedData: derived });
  assert.deepEqual(workspace.slice(0, 3), ["build", "-workspace", "/work/shop/Shop.xcworkspace"]);
  assert.equal(workspace[workspace.indexOf("-destination") + 1], "generic/platform=iOS Simulator", "no phone named: any simulator");
  assert.throws(() => xcodebuildArgs({ scheme: "Shop" }, { derivedData: derived }), /names neither a project nor a workspace/);
});

test("staleness: a source, an asset, the project file, an option or the runtime newer than the stamp; a file added or removed; never Xcode's own state, the pictures or the build folder", () => {
  const root = shopProject();
  const first = sourceState(root);
  assert.ok(first.count >= 6, `the project's inputs are counted (${first.count})`);
  const stamp = { sources: first, xcode: "27B52", scheme: "Shop", container: path.join(root, "Shop.xcodeproj"), app: "/x/Shop.app" };
  const why = (more = {}) => staleWhy({ stamp, sources: sourceState(root), xcode: xcodeOf(root), xcodeVersion: "27B52", ...more });
  assert.equal(why({ stamp: null }), "it was never built here");
  assert.equal(why(), null, "nothing changed");

  write(path.join(root, "Shop.xcodeproj", "xcuserdata", "me.xcuserdatad", "UserInterfaceState.xcuserstate"), "more noise");
  write(path.join(root, "design-canvas", "shots", "main", "b.png"), "png");
  write(path.join(root, "design-canvas", ".build", "ios", "Build", "y.swift"), "// derived");
  write(path.join(root, "README.md"), "# Shop, again\n");
  assert.equal(why(), null, "Xcode's window state, the pictures, the build output and a readme change nothing in the app");

  assert.match(why({ xcodeVersion: "27C10" }), /Xcode changed \(27B52 to 27C10\)/);
  assert.match(why({ xcode: xcodeOf(root, { scheme: "ShopDev" }) }), /the scheme changed \(Shop to ShopDev\)/);

  write(path.join(root, "design-canvas", "project", "explore", "checkout", "summary", "1-compact.swift"), "// option, edited\n");
  assert.match(why(), /design-canvas\/project\/explore\/checkout\/summary\/1-compact\.swift changed/, "an option edited through its link counts");
  stamp.sources = sourceState(root);

  write(path.join(root, "Shop", "Assets.xcassets", "AppIcon.appiconset", "icon.png"), "png");
  assert.match(why(), /a file was added or removed/);
  stamp.sources = sourceState(root);
  rmSync(path.join(root, "Shop", "Info.plist"));
  assert.match(why(), /a file was added or removed/);
  stamp.sources = sourceState(root);

  write(path.join(root, "Shop", "App.swift"), "@main struct ShopApp { }\n");
  assert.match(why(), /Shop\/App\.swift changed/);
});

test("a build: xcodebuild once, the app found by its bundle id, the stamp written; the next prepare builds nothing and installs nothing", async () => {
  const root = shopProject();
  const run = fakeRun({ apps: ["Shop", "ShopWidgets"] });
  const device = fakeDevice();
  const first = await prepareApp({ root, settings: settingsOf(root), device, run });
  assert.equal(first.ok, true, first.why);
  assert.equal(first.rebuilt, true);
  assert.equal(first.installed, true);
  assert.equal(first.bundleId, "dev.example.shop");
  assert.equal(first.app, path.join(buildPaths(root).products, "Shop.app"));
  assert.equal(run.builds(), 1);
  const build = run.calls.find((one) => one.includes("build"));
  assert.equal(build[build.indexOf("-destination") + 1], `id=${UDID}`, "built for the phone it installs on");
  assert.deepEqual(device.calls.filter((one) => one[0] === "install"), [["install", first.app]]);
  const stamp = readStamp(root);
  assert.equal(stamp.bundleId, "dev.example.shop");
  assert.equal(stamp.xcode, "27B52");
  assert.equal(stamp.installed[UDID], stamp.builtAt);
  assert.ok(existsSync(buildPaths(root).log), "the build's output is kept beside the stamp");

  const again = await prepareApp({ root, settings: settingsOf(root), device, run });
  assert.deepEqual([again.ok, again.rebuilt, again.installed, run.builds()], [true, false, false, 1], "nothing changed: no build, no install");

  device.remove();
  const removed = await prepareApp({ root, settings: settingsOf(root), device, run });
  assert.deepEqual([removed.rebuilt, removed.installed, run.builds()], [false, true, 1], "the app was deleted from the phone: installed again, not rebuilt");

  write(path.join(root, "Shop", "App.swift"), "@main struct ShopApp { var x = 1 }\n");
  const changed = await prepareApp({ root, settings: settingsOf(root), device, run });
  assert.deepEqual([changed.rebuilt, changed.installed, run.builds()], [true, true, 2]);
  assert.match(changed.why, /Shop\/App\.swift changed/, "it says why it built");

  const forced = await buildApp({ root, settings: settingsOf(root), udid: UDID, run, force: true });
  assert.deepEqual([forced.ok, forced.rebuilt, run.builds()], [true, true, 3]);
});

test("the bundle id comes from the built app when the settings have none; several apps and no way to choose is refused by name", async () => {
  const root = shopProject();
  const one = await buildApp({ root, settings: { xcode: xcodeOf(root) }, udid: UDID, run: fakeRun({ bundleId: "dev.example.read" }) });
  assert.equal(one.ok, true, one.why);
  assert.equal(one.bundleId, "dev.example.read");

  const other = shopProject();
  const several = await buildApp({ root: other, settings: { xcode: xcodeOf(other, { scheme: "Everything" }) }, udid: UDID, run: fakeRun({ apps: ["Shop", "Admin"] }) });
  assert.equal(several.ok, false);
  assert.match(several.why, /several apps were built \(Admin\.app, Shop\.app\)/);
  assert.match(several.why, /"simulator": \{ "bundleId": "<app id>" \}/);
});

test("a failed build: no stamp, the compiler's errors with their files (an option reached through its link named by its real path), the log kept", async () => {
  const root = shopProject();
  const link = path.join(root, "Shop", "DesignCanvas", "1-compact.swift");
  const log = [
    "CompileSwift normal arm64 /x",
    `${link}:12:5: error: cannot find 'PrimaryButon' in scope`,
    `${path.join(root, "Shop", "App.swift")}:3:1: warning: unused`,
    `${path.join(root, "Shop", "App.swift")}:4:9: error: expected '}' in struct`,
    `${path.join(root, "Shop", "App.swift")}:4:9: error: expected '}' in struct`,
    "** BUILD FAILED **",
  ].join("\n");
  const failed = await buildApp({ root, settings: settingsOf(root), udid: UDID, run: fakeRun({ ok: false, log }) });
  assert.equal(failed.ok, false);
  assert.equal(readStamp(root), null, "a failed build leaves no stamp, so the next prepare builds again");
  assert.match(failed.why, /the Debug build failed: .*1-compact\.swift:12:5: cannot find 'PrimaryButon' in scope/);
  assert.deepEqual(failed.errors, [
    { file: link, real: path.join(root, "design-canvas", "project", "explore", "checkout", "summary", "1-compact.swift"), line: 12, column: 5, message: "cannot find 'PrimaryButon' in scope" },
    { file: path.join(root, "Shop", "App.swift"), real: path.join(root, "Shop", "App.swift"), line: 4, column: 9, message: "expected '}' in struct" },
  ]);
  assert.match(readFileSync(buildPaths(root).log, "utf8"), /BUILD FAILED/);
  assert.deepEqual(compileErrors("ld: error: undefined symbol: _foo\nerror: Signing for \"Shop\" requires a development team."), [
    { file: null, real: null, line: null, column: null, message: "undefined symbol: _foo" },
    { file: null, real: null, line: null, column: null, message: 'Signing for "Shop" requires a development team.' },
  ]);
});

test("install refuses a build it cannot find, and a project with no xcode settings is refused with the fix", async () => {
  const root = shopProject();
  assert.deepEqual(await installApp({ root, device: fakeDevice(), built: { app: path.join(root, "nope.app"), bundleId: "x", builtAt: "t" } }), {
    ok: false,
    installed: false,
    why: `the built app is missing (${path.join(root, "nope.app")}): build again`,
  });
  const refused = await prepareApp({ root, settings: {}, device: fakeDevice(), run: fakeRun() });
  assert.equal(refused.ok, false);
  assert.match(refused.why, /"xcode": \{ "project": "<name>\.xcodeproj", "scheme": "<scheme>" \}/);
});

/* ------------------------------------------------------------------ sandbox.mjs, against a container on disk */

/** A simulator's app data container and an app group container, as simctl lays them out, and a device that answers for them. */
function fakeContainers() {
  const home = scratchDir("sim");
  const data = path.join(home, "data", "Containers", "Data", "Application", "6C1F0B9E-0000-4000-8000-000000000001");
  const group = path.join(home, "data", "Containers", "Shared", "AppGroup", "6C1F0B9E-0000-4000-8000-000000000002");
  write(path.join(data, "Documents", "orders.json"), '["seed"]');
  write(path.join(data, "Library", "Preferences", "dev.example.shop.plist"), "seed prefs");
  write(path.join(data, "Library", "Application Support", "default.store"), "seed store");
  write(path.join(group, "Library", "shared.sqlite"), "seed group");
  const calls = [];
  const device = {
    calls,
    async target() {
      return { ok: true, id: UDID };
    },
    async terminate(appId) {
      calls.push(["terminate", appId]);
      return { ok: true };
    },
    async on(verb, args) {
      calls.push([...verb, ...args]);
      if (verb[0] === "get_app_container" && args[1] === "data") return { ok: true, stdout: `${data}\n` };
      if (verb[0] === "get_app_container" && args[1] === "groups") return { ok: true, stdout: `group.dev.example.shop\t${group}\n` };
      if (verb[0] === "spawn") return { ok: true, stdout: "" };
      return { ok: false, why: "unexpected" };
    },
  };
  return { data, group, device };
}

test("the sandbox: the app stopped, its data and group containers copied into design-canvas/.build, put back whole, its preferences told to the phone again", async () => {
  const root = scratchDir("sandbox-project");
  const { data, group, device } = fakeContainers();
  assert.equal(hasSnapshot({ root, udid: UDID, appId: "dev.example.shop" }), false);
  const taken = await snapshotData({ root, device, appId: "dev.example.shop" });
  assert.equal(taken.ok, true, taken.why);
  const paths = sandboxPaths(root, UDID, "dev.example.shop");
  assert.equal(paths.dir, path.join(root, "design-canvas", ".build", "ios", "sandbox", UDID, "dev.example.shop"));
  assert.ok(!paths.dir.startsWith(tmpdir()) || root.startsWith(tmpdir()), "kept in the project, never in a system temp folder");
  assert.equal(readFileSync(path.join(paths.data, "Documents", "orders.json"), "utf8"), '["seed"]');
  assert.equal(readFileSync(path.join(paths.groups, "group.dev.example.shop", "Library", "shared.sqlite"), "utf8"), "seed group");
  assert.deepEqual(device.calls[0], ["terminate", "dev.example.shop"], "stopped first, so nothing is half written");
  assert.deepEqual(
    device.calls.filter((one) => one[0] === "spawn"),
    [["spawn", "defaults", "export", path.join(data, "Library", "Preferences", "dev.example.shop"), path.join(paths.data, "Library", "Preferences", "dev.example.shop.plist")]],
    "the preferences are taken from the phone's preferences service, which may not have written its file yet",
  );
  assert.equal(hasSnapshot({ root, udid: UDID, appId: "dev.example.shop" }), true);

  write(path.join(data, "Documents", "orders.json"), '["seed","deleted by a press"]');
  write(path.join(data, "Documents", "new.json"), "made by a press");
  write(path.join(data, "Library", "Preferences", "dev.example.shop.other.plist"), "new domain");
  write(path.join(group, "Library", "shared.sqlite"), "changed");
  device.calls.length = 0;
  const restored = await restoreData({ root, device, appId: "dev.example.shop" });
  assert.equal(restored.ok, true, restored.why);
  assert.deepEqual(device.calls[0], ["terminate", "dev.example.shop"]);
  assert.equal(readFileSync(path.join(data, "Documents", "orders.json"), "utf8"), '["seed"]');
  assert.equal(existsSync(path.join(data, "Documents", "new.json")), false, "a file the run made is gone");
  assert.equal(readFileSync(path.join(group, "Library", "shared.sqlite"), "utf8"), "seed group");
  const spawned = device.calls.filter((one) => one[0] === "spawn");
  assert.deepEqual(spawned, [
    ["spawn", "defaults", "delete", path.join(data, "Library", "Preferences", "dev.example.shop.other")],
    ["spawn", "defaults", "import", path.join(data, "Library", "Preferences", "dev.example.shop"), path.join(paths.data, "Library", "Preferences", "dev.example.shop.plist")],
  ]);
});

test("the sandbox refuses: no bundle id, no snapshot, and a container path that is not an app's data container (nothing is deleted)", async () => {
  const root = scratchDir("sandbox-refusals");
  const { device } = fakeContainers();
  assert.match((await snapshotData({ root, device, appId: null })).why, /needs the app's bundle id/);
  assert.match((await restoreData({ root, device, appId: "dev.example.shop" })).why, /no snapshot of dev\.example\.shop/);
  await snapshotData({ root, device, appId: "dev.example.shop" });
  const odd = scratchDir("not-a-container");
  write(path.join(odd, "keep.txt"), "keep");
  const lying = { ...device, on: async (verb, args) => (verb[0] === "get_app_container" && args[1] === "data" ? { ok: true, stdout: `${odd}\n` } : device.on(verb, args)) };
  const refused = await restoreData({ root, device: lying, appId: "dev.example.shop" });
  assert.equal(refused.ok, false);
  assert.match(refused.why, /is not an app data container/);
  assert.equal(readFileSync(path.join(odd, "keep.txt"), "utf8"), "keep");
});

/* ------------------------------------------------------------------ the runtime, compiled with Xcode's Swift */

const swiftc = spawnSync("xcrun", ["--find", "swiftc"], { encoding: "utf8" });
const NO_XCODE = swiftc.status === 0 ? false : "Xcode's Swift compiler is not on this Mac (xcrun --find swiftc)";

/** The runtime with a harness, built for the Mac: the address parser and the network rules need only Foundation. */
let harness = null;
function macHarness() {
  if (harness) return harness;
  const dir = scratchDir("harness");
  const main = path.join(dir, "main.swift");
  writeFileSync(main, HARNESS);
  const bin = path.join(dir, "harness");
  const built = spawnSync("xcrun", ["swiftc", "-swift-version", "6", "-o", bin, RUNTIME, main], { encoding: "utf8", timeout: 300_000 });
  assert.equal(built.status, 0, `the runtime builds for the Mac with Swift 6:\n${built.stderr}`);
  assert.doesNotMatch(built.stderr, /warning:/, `no warnings:\n${built.stderr}`);
  harness = bin;
  return bin;
}

const HARNESS = String.raw`
import Foundation

func json(_ value: Any?) -> String {
  let data = try! JSONSerialization.data(withJSONObject: value ?? NSNull(), options: [.fragmentsAllowed, .sortedKeys])
  return String(decoding: data, as: UTF8.self)
}
func record(_ address: DesignCanvasAddress) -> [String: Any] {
  var out: [String: Any] = [
    "kind": address.kind.rawValue, "route": address.route, "path": address.path, "query": address.query, "hash": address.hash,
    "state": address.state as Any? ?? NSNull(), "explore": NSNull(), "system": NSNull(),
  ]
  if let explore = address.explore {
    out["explore"] = ["slug": explore.slug, "question": explore.question, "option": explore.option, "state": explore.state as Any? ?? NSNull()]
  }
  if let system = address.system { out["system"] = ["sets": system.sets, "cell": system.cell as Any? ?? NSNull()] }
  return out
}

nonisolated final class Box: @unchecked Sendable {
  let lock = NSLock()
  var value: [String: Any]? = nil
  func set(_ v: [String: Any]) { lock.lock(); value = v; lock.unlock() }
  func get() -> [String: Any]? { lock.lock(); defer { lock.unlock() }; return value }
}

func send(_ session: URLSession, _ method: String, _ url: String, body: String? = nil, wait: Double = 8) -> [String: Any] {
  var request = URLRequest(url: URL(string: url)!)
  request.httpMethod = method
  if let body {
    request.httpBody = Data(body.utf8)
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
  }
  let box = Box()
  let done = DispatchSemaphore(value: 0)
  let task = session.dataTask(with: request) { data, response, error in
    if let error = error as? URLError {
      box.set(["error": error.code.rawValue])
    } else {
      box.set(["status": (response as? HTTPURLResponse)?.statusCode ?? 0, "body": String(decoding: data ?? Data(), as: UTF8.self)])
    }
    done.signal()
  }
  task.resume()
  if done.wait(timeout: .now() + wait) == .timedOut {
    task.cancel()
    return ["pending": true]
  }
  return box.get() ?? [:]
}

let arguments = CommandLine.arguments
if arguments[1] == "parse" {
  while let line = readLine(strippingNewline: true) {
    let address = line.replacingOccurrences(of: "\\n", with: "\n")
    do { print(json(record(try DesignCanvasAddress.parse(address)))) } catch { print(json(["error": "\(error)"])) }
  }
} else {
  let base = arguments[2]
  DesignCanvasNetwork.install()
  let custom = URLSessionConfiguration.default
  custom.timeoutIntervalForRequest = 20
  custom.httpAdditionalHeaders = ["X-Custom": "1"]
  let mine = URLSession(configuration: custom)
  let ephemeral = URLSession(configuration: .ephemeral)
  var out: [String: Any] = [:]
  out["customAnswer"] = send(mine, "GET", base + "/api/orders?page=1")
  out["ephemeralFail"] = send(ephemeral, "GET", base + "/api/broken")
  out["sharedAnswer"] = send(URLSession.shared, "GET", base + "/api/orders")
  out["customWrite"] = send(mine, "POST", base + "/api/save", body: "{\"name\":\"x\"}")
  out["customLive"] = send(mine, "GET", base + "/api/live")
  out["graphqlAnswer"] = send(mine, "POST", base + "/graphql", body: "{\"operationName\":\"Orders\",\"query\":\"query Orders { orders { id } }\"}")
  out["graphqlMutation"] = send(mine, "POST", base + "/graphql", body: "{\"query\":\"mutation SaveOrder { save { id } }\"}")
  out["graphqlRead"] = send(mine, "POST", base + "/graphql", body: "{\"query\":\"# a comment\\nquery Me { me { id } }\"}")
  out["customHold"] = send(mine, "GET", base + "/api/slow", wait: 1.5)
  let reportFile = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("design-canvas-network.json")
  if let data = try? Data(contentsOf: reportFile) {
    out["report"] = try? JSONSerialization.jsonObject(with: data)
    try? FileManager.default.removeItem(at: reportFile)
  }
  print(json(out))
}
`;

const PARITY = [
  "/",
  "/orders",
  "/orders?tab=open",
  "/orders?canvas=empty",
  "/orders?canvas=empty&tab=open#top",
  "/orders?canvas=a&canvas=b&tab=1&tab=2",
  "/checkout?explore=checkout/summary/1-compact&state=default",
  "/checkout?explore=checkout/summary/1-compact&state=loading&tab=x",
  "/design-canvas/explore/checkout/summary/2-wide?state=empty",
  "/base/design-canvas/explore/a/b/c/",
  "/design-canvas/explore/x/design-canvas/explore/a/b/c",
  "/design-canvas/system/buttons,fields?cell=buttons/primary/default",
  "/design-canvas/system/ buttons , badges ",
  "/search?q=gold+ring&canvas=signed%20out",
  "/p?design-canvas-open=main~frame-1&x=1",
  "/x?state=own",
  "/a?b&c=",
  "/a?%E0%A4%A=bad",
  "https://shop.example.com/orders/1?canvas=one#h",
  "  /orders?canvas=padded  ",
  "orders",
  "",
  "/x?explore=a/b",
  "/x?explore=a//c",
  "/design-canvas/system/",
  "/design-canvas/system",
];

test("the Swift address parser reads every address exactly as parseCanvasAddress does, field by field, and refuses the same ones", { skip: NO_XCODE, timeout: 600_000 }, () => {
  const bin = macHarness();
  const out = execFileSync(bin, ["parse"], { input: `${PARITY.map((one) => one.replace(/\n/g, "\\n")).join("\n")}\n`, encoding: "utf8" }).trim().split("\n");
  assert.equal(out.length, PARITY.length);
  PARITY.forEach((address, at) => {
    const swift = JSON.parse(out[at]);
    let js;
    try {
      js = parseCanvasAddress(address);
    } catch (error) {
      js = { error: error.message };
    }
    if (js.error) {
      assert.ok(swift.error, `${JSON.stringify(address)} is refused in Swift too (JS: ${js.error})`);
      assert.equal(swift.error, js.error, `the same reason for ${JSON.stringify(address)}`);
    } else assert.deepEqual(swift, JSON.parse(JSON.stringify(js)), `the same record for ${JSON.stringify(address)}`);
  });
});

/** A local server that counts what reaches it, so an answered, held or aborted request is proved never sent. */
async function countingServer() {
  const seen = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      seen.push({ method: request.method, url: request.url, body, custom: request.headers["x-custom"] ?? null });
      response.writeHead(200, { "content-type": "text/plain" });
      response.end(request.url.startsWith("/graphql") ? '{"data":{"me":{"id":"live"}}}' : "live");
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { seen, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((done) => server.close(done)) };
}

const RULES = [
  { answer: "/api/orders", data: { orders: [1, 2] } },
  { fail: "/api/broken", message: "Offline" },
  { hold: "/api/slow" },
  { answer: "Orders", data: { orders: [] } },
];

/** The network checks shared by the Mac run and the phone run: what each request got, and what reached the server. */
function assertNetwork(out, seen, report) {
  assert.deepEqual(out.customAnswer, { status: 200, body: '{"orders":[1,2]}' }, "a session made from its own configuration is answered by the rule");
  assert.deepEqual(out.ephemeralFail, { status: 500, body: '{"error":"Offline"}' }, "an ephemeral session too, with the web's failure body");
  assert.deepEqual(out.sharedAnswer, { status: 200, body: '{"orders":[1,2]}' }, "and the shared session");
  assert.ok(out.customWrite.error, `a write is aborted (${JSON.stringify(out.customWrite)})`);
  assert.deepEqual(out.customLive, { status: 200, body: "live" }, "a read no rule names goes to the server untouched");
  assert.deepEqual(out.graphqlAnswer, { status: 200, body: '{"data":{"orders":[]}}' }, "a GraphQL operation is answered by its name");
  assert.ok(out.graphqlMutation.error, `a GraphQL mutation is a write, aborted (${JSON.stringify(out.graphqlMutation)})`);
  assert.deepEqual(out.graphqlRead, { status: 200, body: '{"data":{"me":{"id":"live"}}}' }, "a GraphQL read no rule names reaches the server, body intact");
  assert.deepEqual(out.customHold, { pending: true }, "a held request is never answered");
  const reached = seen.map((one) => `${one.method} ${one.url}`);
  assert.deepEqual(reached, ["GET /api/live", "POST /graphql"], "only the two unruled reads reached the server");
  assert.equal(seen[0].custom, "1", "the session's own configuration (its headers) is kept");
  assert.match(seen[1].body, /query Me/, "the forwarded read carries its body");
  assert.deepEqual(
    Object.fromEntries(report.rules.map((one) => [one.rule, one.hits])),
    { "answer /api/orders": 2, "fail /api/broken": 1, "hold /api/slow": 1, "answer Orders": 1 },
    "every rule's hits are written where the tools can read them",
  );
  assert.deepEqual(report.aborted.map((one) => one.replace(/127\.0\.0\.1:\d+/, "HOST")), ["POST HOST/api/save", "mutation SaveOrder"]);
}

test("the network rules in the runtime: a session made from its own configuration is held, failed and answered; writes abort; the rest is untouched", { skip: NO_XCODE, timeout: 600_000 }, async () => {
  const bin = macHarness();
  /* Asynchronous on purpose: a synchronous run would stop the local server from answering. */
  const runHarness = async (base, env) => {
    const child = spawn(bin, ["network", base, ...(env.DESIGN_CANVAS_NETWORK ? ["-designCanvasAddress", "/"] : [])], { env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const code = await new Promise((done) => child.on("close", done));
    assert.equal(code, 0, stderr);
    return JSON.parse(stdout);
  };
  const server = await countingServer();
  try {
    const out = await runHarness(server.base, { ...process.env, DESIGN_CANVAS_NETWORK: JSON.stringify(RULES) });
    assert.ok(out.report, "the runtime wrote its report in the app's temporary folder");
    assertNetwork(out, server.seen, out.report);
  } finally {
    await server.close();
  }

  const inert = await countingServer();
  try {
    const got = await runHarness(inert.base, Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "DESIGN_CANVAS_NETWORK")));
    assert.deepEqual(got.customAnswer, { status: 200, body: "live" }, "not launched by the canvas: the runtime does nothing at all");
    assert.ok(inert.seen.some((one) => one.method === "POST" && one.url === "/api/save"), "and writes go out as the app sends them");
    assert.equal(got.report, undefined, "and writes no report");
  } finally {
    await inert.close();
  }
});

/** Sample generated files and an app that uses everything, in the shapes the installer and the generators write. */
const SAMPLE_OPTIONS = `import SwiftUI

@objc(DesignCanvasOptions) final class CanvasOptions: NSObject, DesignCanvasOptionSource {
  static func view(_ key: String, state: String, props: [String: Any]) -> AnyView? {
    switch key {
    case "fixture/hero/1-blue": return AnyView(Color(red: 0, green: 0, blue: 1).frame(width: 240, height: 240))
    case "fixture/page/1-blue": return AnyView(Color(red: 0, green: 0, blue: 1))
    default: return nil
    }
  }
}
`;
const SAMPLE_SPECIMENS = `import SwiftUI

@objc(DesignCanvasSpecimens) final class CanvasSpecimens: NSObject, DesignCanvasSpecimenSource {
  static func cells(_ sets: [String]) -> [DesignCanvasCell] {
    var cells: [DesignCanvasCell] = []
    if sets.contains("fixture-swatch") {
      for state in ["default", "disabled", "dark", "large-text"] {
        cells.append(DesignCanvasCell(set: "fixture-swatch", variant: "red", state: state, view: AnyView(Color(red: 1, green: 0, blue: 0).frame(width: 240, height: 240))))
      }
    }
    return cells
  }
}
`;
const SAMPLE_APP = `import SwiftUI
import UIKit

@main
struct SampleApp: App {
  init() { DesignCanvas.start() } // design-canvas:local
  var body: some Scene { WindowGroup { SampleView() } }
}

struct SampleView: View {
  var body: some View {
    CanvasSlot("checkout/summary", props: ["total": 42]) { // design-canvas:local
      Text("3 items")
    } // design-canvas:local
  }
}

final class SettingsController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    let slot = CanvasSlotView("settings/header", content: UILabel()) // design-canvas:local
    view.addSubview(slot)
  }
}
`;

const MODES = [
  { name: "Swift 5", flags: ["-swift-version", "5"] },
  { name: "Swift 6", flags: ["-swift-version", "6"] },
  { name: "Swift 6, main actor by default", flags: ["-swift-version", "6", "-default-isolation", "MainActor"] },
];

test("the runtime, both starters and sample generated files type-check for the iPhone simulator in every language mode an app may use, with no warning", { skip: NO_XCODE, timeout: 600_000 }, () => {
  const dir = scratchDir("typecheck");
  const files = { "Options.swift": SAMPLE_OPTIONS, "Specimens.swift": SAMPLE_SPECIMENS, "App.swift": SAMPLE_APP };
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  const inputs = [RUNTIME, STATES, ROUTES, ...Object.keys(files).map((name) => path.join(dir, name))];
  for (const mode of MODES) {
    const checked = spawnSync("xcrun", ["--sdk", "iphonesimulator", "swiftc", "-typecheck", "-target", "arm64-apple-ios17.0-simulator", ...mode.flags, ...inputs], { encoding: "utf8", timeout: 300_000 });
    assert.equal(checked.status, 0, `${mode.name}:\n${checked.stderr}`);
    assert.doesNotMatch(checked.stderr, /warning:/, `${mode.name}, no warnings:\n${checked.stderr}`);
  }
  for (const starter of [STATES, ROUTES]) {
    const text = readFileSync(starter, "utf8");
    assert.match(text, /design-canvas/, "a starter says what it is");
    assert.doesNotMatch(text, /\bfatalError\b/, "a starter never stops the app");
  }
  assert.match(readFileSync(STATES, "utf8"), /@objc\(DesignCanvasStates\)/);
  assert.match(readFileSync(ROUTES, "utf8"), /@objc\(DesignCanvasRoutes\)/);
});

/* ------------------------------------------------------------------ end to end, on the canvas's own simulator */

const E2E = process.env.CANVAS_IOS_E2E === "1" ? (NO_XCODE ? NO_XCODE : false) : "set CANVAS_IOS_E2E=1 to build and run the runtime on the canvas's own simulator";
const CANVAS_PHONE = "Design Canvas iPhone 17 Pro";
const FIXTURE_ID = "dev.designcanvas.runtimefixture";

/** The canvas's own simulator: found by name, created once on the newest iOS runtime when missing, booted. */
async function canvasPhone() {
  const xcrun = (args, timeout = 120_000) => runCommand("xcrun", ["simctl", ...args], { timeout });
  const listed = JSON.parse((await xcrun(["list", "devices", "available", "--json"])).stdout);
  let phone = Object.values(listed.devices)
    .flat()
    .find((one) => one.name === CANVAS_PHONE);
  if (!phone) {
    const runtimes = JSON.parse((await xcrun(["list", "runtimes", "--json"])).stdout).runtimes.filter((one) => one.isAvailable && one.platform === "iOS");
    const newest = runtimes.sort((a, b) => a.version.localeCompare(b.version, undefined, { numeric: true })).at(-1);
    const type = newest.supportedDeviceTypes.find((one) => one.name === "iPhone 17 Pro") ?? newest.supportedDeviceTypes.find((one) => /iPhone/.test(one.name));
    const made = await xcrun(["create", CANVAS_PHONE, type.identifier, newest.identifier]);
    assert.equal(made.ok, true, made.stderr);
    phone = { udid: made.stdout.trim(), state: "Shutdown" };
  }
  const started = phone.state !== "Booted";
  if (started) {
    await xcrun(["boot", phone.udid]);
    const ready = await xcrun(["bootstatus", phone.udid, "-b"], 300_000);
    assert.equal(ready.ok, true, ready.stderr);
  }
  return { udid: phone.udid, started, shutdown: () => (started ? xcrun(["shutdown", phone.udid]) : null) };
}

const FIXTURE_PBXPROJ = `// !$*UTF8*$!
{
	archiveVersion = 1;
	classes = {
	};
	objectVersion = 77;
	objects = {
		A0000000000000000000000A /* Fixture.app */ = {isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = Fixture.app; sourceTree = BUILT_PRODUCTS_DIR; };
		A0000000000000000000000B /* Fixture */ = {isa = PBXFileSystemSynchronizedRootGroup; path = Fixture; sourceTree = "<group>"; };
		A0000000000000000000000C = {isa = PBXGroup; children = (A0000000000000000000000B /* Fixture */, A0000000000000000000000D /* Products */, ); sourceTree = "<group>"; };
		A0000000000000000000000D /* Products */ = {isa = PBXGroup; children = (A0000000000000000000000A /* Fixture.app */, ); name = Products; sourceTree = "<group>"; };
		A0000000000000000000000E /* Fixture */ = {
			isa = PBXNativeTarget;
			buildConfigurationList = A0000000000000000000000F;
			buildPhases = (A00000000000000000000010 /* Sources */, A00000000000000000000011 /* Resources */, );
			buildRules = ( );
			dependencies = ( );
			fileSystemSynchronizedGroups = (A0000000000000000000000B /* Fixture */, );
			name = Fixture;
			productName = Fixture;
			productReference = A0000000000000000000000A /* Fixture.app */;
			productType = "com.apple.product-type.application";
		};
		A00000000000000000000010 /* Sources */ = {isa = PBXSourcesBuildPhase; buildActionMask = 2147483647; files = ( ); runOnlyForDeploymentPostprocessing = 0; };
		A00000000000000000000011 /* Resources */ = {isa = PBXResourcesBuildPhase; buildActionMask = 2147483647; files = ( ); runOnlyForDeploymentPostprocessing = 0; };
		A00000000000000000000012 /* Project object */ = {
			isa = PBXProject;
			attributes = {BuildIndependentTargetsInParallel = YES; LastUpgradeCheck = 2700; };
			buildConfigurationList = A00000000000000000000013;
			developmentRegion = en;
			hasScannedForEncodings = 0;
			knownRegions = (en, Base, );
			mainGroup = A0000000000000000000000C;
			minimizedProjectReferenceProxies = 1;
			preferredProjectObjectVersion = 77;
			productRefGroup = A0000000000000000000000D /* Products */;
			projectDirPath = "";
			projectRoot = "";
			targets = (A0000000000000000000000E /* Fixture */, );
		};
		A00000000000000000000014 /* Debug */ = {isa = XCBuildConfiguration; buildSettings = {
			CODE_SIGNING_ALLOWED = NO;
			GENERATE_INFOPLIST_FILE = YES;
			INFOPLIST_KEY_UILaunchScreen_Generation = YES;
			INFOPLIST_KEY_UIApplicationSceneManifest_Generation = YES;
			IPHONEOS_DEPLOYMENT_TARGET = 17.0;
			PRODUCT_BUNDLE_IDENTIFIER = ${FIXTURE_ID};
			PRODUCT_NAME = "$(TARGET_NAME)";
			SDKROOT = iphoneos;
			SWIFT_VERSION = 6.0;
			SWIFT_DEFAULT_ACTOR_ISOLATION = MainActor;
			SWIFT_APPROACHABLE_CONCURRENCY = YES;
			TARGETED_DEVICE_FAMILY = 1;
		}; name = Debug; };
		A00000000000000000000015 /* Release */ = {isa = XCBuildConfiguration; buildSettings = {
			CODE_SIGNING_ALLOWED = NO;
			GENERATE_INFOPLIST_FILE = YES;
			PRODUCT_BUNDLE_IDENTIFIER = ${FIXTURE_ID};
			PRODUCT_NAME = "$(TARGET_NAME)";
			SDKROOT = iphoneos;
			SWIFT_VERSION = 6.0;
		}; name = Release; };
		A00000000000000000000016 /* Debug */ = {isa = XCBuildConfiguration; buildSettings = {IPHONEOS_DEPLOYMENT_TARGET = 17.0; ONLY_ACTIVE_ARCH = YES; SDKROOT = iphoneos; SWIFT_OPTIMIZATION_LEVEL = "-Onone"; }; name = Debug; };
		A00000000000000000000017 /* Release */ = {isa = XCBuildConfiguration; buildSettings = {IPHONEOS_DEPLOYMENT_TARGET = 17.0; SDKROOT = iphoneos; }; name = Release; };
		A0000000000000000000000F = {isa = XCConfigurationList; buildConfigurations = (A00000000000000000000014 /* Debug */, A00000000000000000000015 /* Release */, ); defaultConfigurationIsVisible = 0; defaultConfigurationName = Debug; };
		A00000000000000000000013 = {isa = XCConfigurationList; buildConfigurations = (A00000000000000000000016 /* Debug */, A00000000000000000000017 /* Release */, ); defaultConfigurationIsVisible = 0; defaultConfigurationName = Debug; };
	};
	rootObject = A00000000000000000000012 /* Project object */;
}
`;

/** The app: green everywhere, one slot, and a probe that does what its launch argument names and writes what it saw. */
const FIXTURE_APP = String.raw`import SwiftUI

@main
struct FixtureApp: App {
  init() { DesignCanvas.start() } // design-canvas:local
  var body: some Scene {
    WindowGroup {
      ZStack {
        Color(red: 0, green: 1, blue: 0).ignoresSafeArea()
        CanvasSlot("fixture/hero") { // design-canvas:local
          Color(red: 0, green: 1, blue: 0).frame(width: 240, height: 240)
        } // design-canvas:local
      }
      .task { await Probe.run() }
    }
  }
}

nonisolated final class Box: @unchecked Sendable {
  let lock = NSLock()
  var value: [String: Any]? = nil
  func set(_ v: [String: Any]) { lock.lock(); value = v; lock.unlock() }
  func get() -> [String: Any]? { lock.lock(); defer { lock.unlock() }; return value }
}

enum Probe {
  static let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]

  nonisolated static func send(_ session: URLSession, _ method: String, _ url: String, body: String? = nil, wait: Double = 8) async -> [String: Any] {
    var request = URLRequest(url: URL(string: url)!)
    request.httpMethod = method
    if let body { request.httpBody = Data(body.utf8); request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
    let box = Box()
    let task = session.dataTask(with: request) { data, response, error in
      if let error = error as? URLError { box.set(["error": error.code.rawValue]) }
      else { box.set(["status": (response as? HTTPURLResponse)?.statusCode ?? 0, "body": String(decoding: data ?? Data(), as: UTF8.self)]) }
    }
    task.resume()
    let end = Date().addingTimeInterval(wait)
    while Date() < end {
      if let got = box.get() { return got }
      try? await Task.sleep(nanoseconds: 50_000_000)
    }
    task.cancel()
    return ["pending": true]
  }

  static func run() async {
    let defaults = UserDefaults.standard
    let mode = defaults.string(forKey: "fixtureMode") ?? "idle"
    let run = defaults.string(forKey: "fixtureRun") ?? "0"
    let file = documents.appendingPathComponent("value.txt")
    var report: [String: Any] = ["run": run, "mode": mode]
    switch mode {
    case "seed", "mutate":
      defaults.set(mode, forKey: "fixtureValue")
      if mode == "mutate" { defaults.set("added", forKey: "fixtureAdded") }
      try? Data(mode.utf8).write(to: file)
    case "network":
      let base = defaults.string(forKey: "fixtureBase") ?? ""
      let custom = URLSessionConfiguration.default
      custom.timeoutIntervalForRequest = 20
      custom.httpAdditionalHeaders = ["X-Custom": "1"]
      let mine = URLSession(configuration: custom)
      let ephemeral = URLSession(configuration: .ephemeral)
      report["customAnswer"] = await send(mine, "GET", base + "/api/orders?page=1")
      report["ephemeralFail"] = await send(ephemeral, "GET", base + "/api/broken")
      report["sharedAnswer"] = await send(URLSession.shared, "GET", base + "/api/orders")
      report["customWrite"] = await send(mine, "POST", base + "/api/save", body: "{\"name\":\"x\"}")
      report["customLive"] = await send(mine, "GET", base + "/api/live")
      report["graphqlAnswer"] = await send(mine, "POST", base + "/graphql", body: "{\"operationName\":\"Orders\",\"query\":\"query Orders { orders { id } }\"}")
      report["graphqlMutation"] = await send(mine, "POST", base + "/graphql", body: "{\"query\":\"mutation SaveOrder { save { id } }\"}")
      report["graphqlRead"] = await send(mine, "POST", base + "/graphql", body: "{\"query\":\"# a comment\\nquery Me { me { id } }\"}")
      report["customHold"] = await send(mine, "GET", base + "/api/slow", wait: 1.5)
    default:
      break
    }
    report["value"] = defaults.string(forKey: "fixtureValue") ?? NSNull()
    report["added"] = defaults.string(forKey: "fixtureAdded") ?? NSNull()
    report["file"] = (try? String(contentsOf: file, encoding: .utf8)) ?? NSNull()
    report["session"] = defaults.string(forKey: "fixtureSession") ?? NSNull()
    let data = try! JSONSerialization.data(withJSONObject: report, options: [.sortedKeys])
    try? data.write(to: documents.appendingPathComponent("report-\(run).json"))
  }
}
`;

const FIXTURE_STATES = `import Foundation

@objc(DesignCanvasStates) final class CanvasStates: NSObject, DesignCanvasStateSource {
  static func apply(_ state: String) -> Bool {
    switch state {
    case "signed-out":
      UserDefaults.standard.set("signed-out", forKey: "fixtureSession")
      return true
    default:
      return false
    }
  }
}
`;

/** The fixture project, laid out as an install leaves it: the canvas's files under design-canvas/, one link per file in the app's folder. */
function fixtureProject() {
  const root = scratchDir("fixture");
  write(path.join(root, "Fixture.xcodeproj", "project.pbxproj"), FIXTURE_PBXPROJ);
  write(path.join(root, "Fixture", "FixtureApp.swift"), FIXTURE_APP);
  const canvasFiles = {
    "design-canvas/ios/DesignCanvas.swift": readFileSync(RUNTIME, "utf8"),
    "design-canvas/project/states.swift": FIXTURE_STATES,
    "design-canvas/project/routes.swift": readFileSync(ROUTES, "utf8"),
    "design-canvas/generated/ios/CanvasOptions.swift": SAMPLE_OPTIONS,
    "design-canvas/generated/ios/CanvasSpecimens.swift": SAMPLE_SPECIMENS,
  };
  mkdirSync(path.join(root, "Fixture", "DesignCanvas"), { recursive: true });
  for (const [file, text] of Object.entries(canvasFiles)) {
    write(path.join(root, file), text);
    symlinkSync(path.join(root, file), path.join(root, "Fixture", "DesignCanvas", path.basename(file)));
  }
  return root;
}

/** Waits for the probe's report of one launch, from the app's data container. */
async function reportOf(device, run, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const found = await device.on(["get_app_container"], [FIXTURE_ID, "data"]);
    const file = found.ok ? path.join(found.stdout.trim(), "Documents", `report-${run}.json`) : null;
    if (file && existsSync(file)) {
      try {
        return { report: JSON.parse(readFileSync(file, "utf8")), container: found.stdout.trim() };
      } catch {
        /* Still being written. */
      }
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error(`the fixture app wrote no report for run ${run}`);
}

let runs = 0;
async function launchFixture(device, { address, network, mode = "idle", more = [] } = {}) {
  runs += 1;
  const inputs = address || network ? launchInputs("ios", { address, network }) : { args: [], env: {} };
  const launched = await device.launch(FIXTURE_ID, { args: [...inputs.args, "-fixtureMode", mode, "-fixtureRun", String(runs), ...more], env: inputs.env, fresh: true });
  assert.equal(launched.ok, true, launched.why);
  return reportOf(device, runs);
}

/** How much of a screenshot is pure red, green and blue, as shares of its pixels. */
async function colorsOf(device) {
  const dir = scratchDir("shot");
  const file = path.join(dir, "shot.png");
  let previous = null;
  for (let tries = 0; tries < 20; tries += 1) {
    const shot = await device.screenshot(file);
    assert.equal(shot.ok, true, shot.why);
    const bytes = readFileSync(file);
    if (previous && bytes.equals(previous)) break;
    previous = bytes;
    await new Promise((done) => setTimeout(done, 300));
  }
  const { w, h, data } = decodePng(previous);
  const counts = { red: 0, green: 0, blue: 0 };
  for (let at = 0; at < w * h * 4; at += 4) {
    const [r, g, b] = [data[at], data[at + 1], data[at + 2]];
    if (r > 180 && g < 110 && b < 110) counts.red += 1;
    else if (g > 180 && r < 110 && b < 110) counts.green += 1;
    else if (b > 180 && r < 110 && g < 140) counts.blue += 1;
  }
  return Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, value / (w * h)]));
}

test("end to end on the canvas's own simulator: build and install, the network rules, the data container put back, the overlay windows", { skip: E2E, timeout: 1_800_000 }, async () => {
  const phone = await canvasPhone();
  const root = fixtureProject();
  const settings = { xcode: { project: path.join(root, "Fixture.xcodeproj"), workspace: null, scheme: "Fixture", appFolder: path.join(root, "Fixture"), urlScheme: null }, simulator: { device: phone.udid, bundleId: FIXTURE_ID } };
  const device = deviceFor(settings, "ios");
  const server = await countingServer();
  try {
    /* Build, stamp, install; then nothing to do. */
    await runCommand("xcrun", ["simctl", "uninstall", phone.udid, FIXTURE_ID]);
    const built = await prepareApp({ root, settings, device });
    assert.equal(built.ok, true, `${built.why}\n${JSON.stringify(built.errors ?? [], null, 1)}`);
    assert.deepEqual([built.rebuilt, built.installed, built.bundleId], [true, true, FIXTURE_ID]);
    const again = await prepareApp({ root, settings, device });
    assert.deepEqual([again.ok, again.rebuilt, again.installed], [true, false, false], "the stamp holds: no second build or install");
    console.log(`e2e: built in design-canvas/.build/ios and installed on ${CANVAS_PHONE} (${phone.udid})`);

    /* The network rules, in a session made from its own configuration, and the pinned state before the first view. */
    const net = await launchFixture(device, { address: "/?canvas=signed-out", network: RULES, mode: "network", more: ["-fixtureBase", server.base] });
    const hits = JSON.parse(readFileSync(path.join(net.container, "tmp", "design-canvas-network.json"), "utf8"));
    assertNetwork(net.report, server.seen, hits);
    assert.equal(net.report.session, "signed-out", "the pinned state was applied before the app's first view ran");
    console.log(`e2e network: ${JSON.stringify(net.report)}`);
    console.log(`e2e network hits: ${JSON.stringify(hits)}`);

    /* The data container: seeded, snapshotted, changed by a run, put back. */
    const seeded = await launchFixture(device, { address: "/", mode: "seed" });
    assert.deepEqual([seeded.report.value, seeded.report.file], ["seed", "seed"]);
    const taken = await snapshotData({ root, device, appId: FIXTURE_ID });
    assert.equal(taken.ok, true, taken.why);
    const snapshotPrefs = path.join(sandboxPaths(root, phone.udid, FIXTURE_ID).data, "Library", "Preferences", `${FIXTURE_ID}.plist`);
    console.log(`e2e snapshot preferences: ${(await runCommand("plutil", ["-p", snapshotPrefs])).stdout.replace(/\s+/g, " ")}`);
    const mutated = await launchFixture(device, { address: "/", mode: "mutate" });
    assert.deepEqual([mutated.report.value, mutated.report.added, mutated.report.file], ["mutate", "added", "mutate"]);
    const restored = await restoreData({ root, device, appId: FIXTURE_ID });
    assert.equal(restored.ok, true, restored.why);
    const read = await launchFixture(device, { address: "/", mode: "read" });
    assert.deepEqual({ value: read.report.value, added: read.report.added, file: read.report.file }, { value: "seed", added: null, file: "seed" }, "the defaults and the files are the snapshot's");
    console.log(`e2e sandbox: seeded ${JSON.stringify(seeded.report)} | mutated ${JSON.stringify(mutated.report)} | after restore ${JSON.stringify(read.report)}`);

    /* The overlay windows over the app, which itself is all green. */
    await launchFixture(device, {});
    const plain = await colorsOf(device);
    assert.ok(plain.green > 0.9 && plain.red === 0 && plain.blue === 0, `the app alone is green (${JSON.stringify(plain)})`);
    await launchFixture(device, { address: "/design-canvas/system/fixture-swatch" });
    const sheet = await colorsOf(device);
    assert.ok(sheet.red > 0.05 && sheet.green < 0.01, `the specimen sheet covers the app and shows its red cells (${JSON.stringify(sheet)})`);
    await launchFixture(device, { address: "/design-canvas/explore/fixture/page/1-blue?state=default" });
    const page = await colorsOf(device);
    assert.ok(page.blue > 0.6 && page.green < 0.01, `an option page covers the app (${JSON.stringify(page)})`);
    await launchFixture(device, { address: "/?explore=fixture/hero/1-blue&state=default" });
    const slotted = await colorsOf(device);
    assert.ok(slotted.blue > 0.05 && slotted.green > 0.5, `a slotted option is drawn in the real screen (${JSON.stringify(slotted)})`);
    console.log(`e2e overlay shares: app ${JSON.stringify(plain)} | specimen ${JSON.stringify(sheet)} | option page ${JSON.stringify(page)} | slot ${JSON.stringify(slotted)}`);
  } finally {
    await server.close();
    await runCommand("xcrun", ["simctl", "terminate", phone.udid, FIXTURE_ID]);
    await runCommand("xcrun", ["simctl", "uninstall", phone.udid, FIXTURE_ID]);
    await phone.shutdown();
  }
});
