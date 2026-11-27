/**
 * The iPhone app fixtures (tool/tests/fixtures/ios/): two small apps as a team would have them, and what an agent writes into
 * design-canvas/ after the install (fixtures/ios/canvas-work/<fixture>/round.json: the files and the slot lines).
 *
 *   swiftui-shop     SwiftUI, a project with a synchronized folder (Xcode 16 and later). Two tabs (Orders, Account); a push from the
 *                    list to an order; a sheet (Edit profile), an alert (the reorder's result), a confirmation dialog (Cancel order)
 *                    and a menu (Sort); the orders loaded with URLSession from a small local server (server/orders.json, served
 *                    here on 127.0.0.1:4791) with its loading, failed and empty states; one POST (/api/cart, the reorder); a
 *                    signed-out state; the link shopfixture://orders/1; the parts PrimaryButton (kind, isLoading, disabled),
 *                    FieldRow, BadgeView and CardView, each with a #Preview; GhostButton, a look-alike of PrimaryButton; one raw
 *                    Button drawn like PrimaryButton (Sign in, AccountView.swift); a welcome sheet on the first launch; and the
 *                    profile kept in SwiftData
 *   uikit-settings   UIKit, an older project whose files are listed in the project file. An app delegate and a scene delegate, a
 *                    navigation controller, a table, a UIButton part (ActionButton) and a view part (PlanBannerView), raw UISwitch
 *                    and UIButton controls, an alert, and one CanvasSlotView hosting a SwiftUI option
 *
 * Two layers:
 *   - always: the fixtures read as iPhone projects from their files, the Swift index finds their parts, look-alike and copies,
 *     and the agent's work fits them (slot lines, option type names, the question maps' lines). No Xcode, no simulator.
 *   - with CANVAS_IOS_E2E=1 (run alone: it builds two apps and boots one simulator): each fixture copied to
 *     ~/design-canvas-lab/fixtures/ios-<fixture>-<n>/ (CANVAS_IOS_E2E_DIR names another folder), committed in a repository of its
 *     own, installed with this skill's installer, given the agent's work, then on the canvas's own simulator ("Design Canvas
 *     iPhone 17 Pro", created once when missing, booted, shut down after when this run booted it): snapped on the phone, the
 *     states and the link opened by the app driver, a round with the two options, and the Design System. The copies and logs stay.
 *
 *   CANVAS_IOS_E2E=1 node --test tool/tests/ios-e2e.test.mjs
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, createWriteStream, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { runCommand } from "../device/index.mjs";
import { swiftIndex } from "../lang/swift.mjs";
import { platformOf } from "../stack.mjs";
import { NO_SKILL_DEPS, SKILL, stopCanvasServer, toolFile } from "./skill-tools.mjs";
import { withBeside, withGo } from "./plan-fixture.mjs";

const FIXTURES = path.join(SKILL, "tool", "tests", "fixtures", "ios");
const SHOP = path.join(FIXTURES, "swiftui-shop");
const SETTINGS = path.join(FIXTURES, "uikit-settings");
const workOf = (name) => path.join(FIXTURES, "canvas-work", name);
const LAB = process.env.CANVAS_IOS_E2E_DIR ? path.resolve(process.env.CANVAS_IOS_E2E_DIR) : path.join(homedir(), "design-canvas-lab", "fixtures");
const CANVAS_PHONE = "Design Canvas iPhone 17 Pro";
const SHOP_PORT = 4791;
const SHOP_ID = "dev.designcanvas.fixture.shop";
const SETTINGS_ID = "dev.designcanvas.fixture.settings";

const NO_XCODE = spawnSync("xcrun", ["--find", "xcodebuild"], { encoding: "utf8" }).status === 0 ? false : "needs Xcode (xcodebuild)";
const E2E = process.env.CANVAS_IOS_E2E !== "1" ? "set CANVAS_IOS_E2E=1 to run it (builds two apps and boots one simulator; run it alone)" : NO_XCODE || NO_SKILL_DEPS;

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const read = (file) => readFileSync(file, "utf8");
const roundOf = (name) => readJson(path.join(workOf(name), "round.json"));

/** The one type an option file declares, as the iPhone adapter names it (ios/options.mjs `optionTypeName`). */
const typeNameOf = (slug, question, id) => `Option_${[slug, question, id].map((part) => part.replace(/[^A-Za-z0-9]/g, "_")).join("_")}`;

/** The part record of `name` in a Swift index, with its file. */
function partOf(index, name) {
  for (const [file, entry] of Object.entries(index.components ?? {})) if (entry.swift?.parts?.[name]) return { file, ...entry.swift.parts[name] };
  return null;
}

/* ------------------------------------------------------------------ always: the fixtures as files */

test("both fixtures read as iPhone projects from their files", () => {
  for (const root of [SHOP, SETTINGS]) {
    const found = platformOf(root);
    assert.equal(found?.platform, "ios", `${path.basename(root)}: ${JSON.stringify(found)}`);
    assert.match(found.why, /\.xcodeproj/, "named by its Xcode project");
  }
  const shop = read(path.join(SHOP, "SwiftUIShop.xcodeproj", "project.pbxproj"));
  assert.match(shop, /isa = PBXFileSystemSynchronizedRootGroup;[\s\S]*?path = SwiftUIShop;/, "the shop compiles a synchronized folder");
  const settings = read(path.join(SETTINGS, "UIKitSettings.xcodeproj", "project.pbxproj"));
  assert.doesNotMatch(settings, /PBXFileSystemSynchronizedRootGroup/, "the settings app is an older project");
  assert.match(settings, /SettingsViewController\.swift in Sources/, "whose files are listed in the project file");
  for (const [root, scheme] of [[SHOP, "SwiftUIShop"], [SETTINGS, "UIKitSettings"]])
    assert.ok(existsSync(path.join(root, `${scheme}.xcodeproj`, "xcshareddata", "xcschemes", `${scheme}.xcscheme`)), `${scheme} has a shared scheme`);
});

test("the shop's link scheme, its server's data and the one write", () => {
  assert.match(read(path.join(SHOP, "Config", "Info.plist")), /<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>shopfixture<\/string>/);
  assert.match(read(path.join(SHOP, "SwiftUIShop", "ShopApp.swift")), /case "orders":[\s\S]*ordersPath = \[id\]/, "shopfixture://orders/<id> opens that order");
  const orders = readJson(path.join(SHOP, "server", "orders.json"));
  assert.deepEqual(orders.map((one) => one.number), ["1001", "1002", "1003"]);
  const store = read(path.join(SHOP, "SwiftUIShop", "Orders", "OrderStore.swift"));
  assert.match(store, new RegExp(`http://127\\.0\\.0\\.1:${SHOP_PORT}`), "the app reads the server this test serves");
  assert.equal(store.match(/httpMethod = "POST"/g)?.length, 1, "one POST");
  const [readPath, writePath] = [...store.matchAll(/\\\(base\)(\/api\/[\w/]+)/g)].map((hit) => hit[1]);
  assert.deepEqual([readPath, writePath], ["/api/orders", "/api/cart"]);
  assert.ok(!writePath.includes(readPath), "the write's address holds nothing of the read's, so a rule on the read never answers the write");
});

test("the Swift index finds the shop's parts, their variants and previews, the look-alike and the hand-drawn copy", async () => {
  const index = await swiftIndex(SHOP);
  const primary = partOf(index, "PrimaryButton");
  assert.deepEqual(primary?.props, { kind: ["primary", "secondary", "destructive"] }, "PrimaryButton's kinds");
  assert.deepEqual(primary.switches, ["isLoading"], "and its busy switch");
  assert.deepEqual(partOf(index, "BadgeView")?.props, { tone: ["neutral", "success", "warning"] });
  for (const name of ["PrimaryButton", "FieldRow", "BadgeView", "CardView", "GhostButton"]) {
    const part = partOf(index, name);
    assert.ok(part, `${name} is a part`);
    assert.ok(part.previews.length > 0, `${name} has a #Preview call`);
  }
  assert.equal(partOf(index, "GhostButton").file, "SwiftUIShop/Components/GhostButton.swift");
  assert.equal(index.raw["SwiftUIShop/Account/AccountView.swift"]?.Button, 1, "Sign in is the one raw Button on the Account screen");
  for (const job of [".sheet", ".alert", ".confirmationDialog", "Menu"])
    assert.ok(Object.values(index.raw).some((counts) => counts[job] > 0), `a raw ${job} is counted`);
});

test("the Swift index finds the settings app's UIKit parts and raw controls", async () => {
  const index = await swiftIndex(SETTINGS);
  const button = partOf(index, "ActionButton");
  assert.equal(button?.kind, "uikit");
  assert.deepEqual(button.conforms, ["UIButton"]);
  assert.deepEqual(button.props, { style: ["primary", "secondary"] });
  assert.ok(partOf(index, "PlanBannerView"), "the banner is a part");
  assert.ok(button.previews.length > 0 && partOf(index, "PlanBannerView").previews.length > 0, "both have a #Preview");
  const raw = index.raw["UIKitSettings/Settings/SettingsViewController.swift"] ?? {};
  assert.equal(raw.UISwitch, 1);
  assert.equal(raw.UIButton, 1, "Contact support");
});

test("the agent's work fits each fixture: slot lines, option types and the question map's lines", () => {
  for (const [name, root] of [["swiftui-shop", SHOP], ["uikit-settings", SETTINGS]]) {
    const round = roundOf(name);
    for (const one of round.files) assert.ok(existsSync(path.join(workOf(name), one.from)), `${name}: ${one.from}`);
    const map = readJson(path.join(workOf(name), round.files.find((one) => one.to.endsWith("/map.json")).from));
    assert.equal(map.canvas, round.canvas);
    for (const question of map.questions) {
      const [file, line] = question.slot.split(":");
      const lines = read(path.join(root, file)).split("\n");
      const slot = round.slots.find((one) => one.file === file);
      assert.ok(slot, `${name}: the slot of ${question.id} is placed by round.json`);
      assert.equal(lines[Number(line) - 1].trim(), slot.find, `${name}: ${question.slot} is the slotted line`);
      assert.equal(lines.filter((one) => one.trim() === slot.find).length, 1, `${name}: "${slot.find}" is on one line only`);
      assert.ok(slot.lines.some((one) => one.includes(`"${round.canvas}/${question.id}"`)), `${name}: the slot is named ${round.canvas}/${question.id}`);
      assert.ok(slot.lines.filter((one) => one.trim() !== slot.find).every((one) => one.endsWith("// design-canvas:local")), `${name}: every added line is local`);
      for (const state of question.states.filter((one) => one.source)) {
        const [at, n] = state.source.split(":");
        assert.ok(read(path.join(root, at)).split("\n").length >= Number(n), `${name}: ${state.source} exists`);
      }
      const options = round.files.filter((one) => one.to.includes(`/explore/${round.canvas}/${question.id}/`) && one.to.endsWith(".swift"));
      assert.equal(options.length, question.options, `${name}: ${question.options} option files`);
      for (const one of options) {
        const id = path.basename(one.to, ".swift");
        const type = typeNameOf(round.canvas, question.id, id);
        assert.match(read(path.join(workOf(name), one.from)), new RegExp(`^struct ${type}: View \\{`, "m"), `${one.from} declares ${type}`);
      }
    }
  }
});

test("the option type names match the iPhone adapter's, once it is in this skill", { skip: existsSync(path.join(SKILL, "tool", "ios", "options.mjs")) ? false : "tool/ios/options.mjs (the iPhone adapter) is not in this copy of the skill" }, async () => {
  const { optionTypeName } = await import("../ios/options.mjs");
  for (const [slug, question, id] of [["orders", "summary", "1-compact"], ["orders", "summary", "2-itemized"], ["settings", "plan", "1-meter"], ["settings", "plan", "2-quiet"]])
    assert.equal(typeNameOf(slug, question, id), optionTypeName(slug, question, id));
});

/* ------------------------------------------------------------------ end to end: helpers */

/** The next free `ios-<name>-<n>` folder under the lab. */
function nextCopy(name) {
  mkdirSync(LAB, { recursive: true });
  const taken = readdirSync(LAB)
    .map((one) => new RegExp(`^ios-${name}-(\\d+)$`).exec(one)?.[1])
    .filter(Boolean)
    .map(Number);
  return path.join(LAB, `ios-${name}-${Math.max(0, ...taken) + 1}`);
}

const git = (root, ...args) => spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", ...args], { cwd: root, encoding: "utf8" });

/** The fixture as its team has it, committed in a repository of its own. */
function teamCopy(t, name) {
  const root = nextCopy(name);
  t.diagnostic(`the copy: ${root}`);
  cpSync(path.join(FIXTURES, name), root, { recursive: true });
  git(root, "init", "-q");
  git(root, "add", "-A");
  assert.equal(git(root, "commit", "-qm", name).status, 0, "the copy is committed");
  return root;
}

/** This skill's installer on the copy; its output kept beside it. */
function install(root) {
  const done = spawnSync(process.execPath, [path.join(SKILL, "scripts", "install-canvas.mjs"), "--target", root], { cwd: root, encoding: "utf8" });
  writeFileSync(`${root}-install.log`, `${done.stdout}\n${done.stderr}`);
  assert.equal(done.status, 0, `the install failed: ${(done.stderr || done.stdout).trim().split("\n").slice(-5).join("\n")}`);
  return readJson(path.join(root, "design-canvas", "settings.json"));
}

/** What an agent writes after the install (canvas-work/<name>/round.json): its files, then each slot's lines in place of the slotted one. */
function applyWork(root, name) {
  const round = roundOf(name);
  for (const one of round.files) {
    const to = path.join(root, one.to);
    mkdirSync(path.dirname(to), { recursive: true });
    cpSync(path.join(workOf(name), one.from), to);
  }
  for (const slot of round.slots) {
    const file = path.join(root, slot.file);
    const lines = read(file).split("\n");
    const at = lines.findIndex((line) => line.trim() === slot.find);
    assert.ok(at >= 0, `${slot.file} holds "${slot.find}"`);
    const indent = /^\s*/.exec(lines[at])[0];
    lines.splice(at, 1, ...slot.lines.map((line) => indent + line));
    writeFileSync(file, lines.join("\n"));
  }
  return round;
}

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

/** The canvas's phone named in the copy's settings, as the install would have named it once the phone exists. */
function usePhone(root, udid) {
  const file = path.join(root, "design-canvas", "settings.json");
  const settings = readJson(file);
  settings.simulator = { ...settings.simulator, device: udid };
  writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
  return settings;
}

/** The shop's server: its orders, and the reorder, whose every arrival is counted (the canvas aborts it, so none should arrive). */
async function shopServer() {
  const orders = read(path.join(SHOP, "server", "orders.json"));
  const seen = { reads: 0, writes: 0 };
  const server = http.createServer((request, response) => {
    if (request.method === "GET" && request.url.startsWith("/api/orders")) {
      seen.reads += 1;
      response.writeHead(200, { "Content-Type": "application/json" }).end(orders);
    } else if (request.method === "POST" && request.url.startsWith("/api/cart")) {
      seen.writes += 1;
      response.writeHead(200, { "Content-Type": "application/json" }).end('{"ok":true}');
    } else response.writeHead(404).end();
  });
  await new Promise((resolve, reject) => {
    server.once("error", (error) => reject(new Error(`the shop's server cannot listen on 127.0.0.1:${SHOP_PORT} (${error.code}): stop what holds the port, then run this again`)));
    server.listen(SHOP_PORT, "127.0.0.1", resolve);
  });
  return { seen, close: () => new Promise((resolve) => server.close(resolve)) };
}

/** Runs a tool to its end without blocking this process (the shop's server lives in it), its output written to `log`. */
const run = (args, { cwd, log }) =>
  new Promise((resolve) => {
    const out = createWriteStream(log);
    let text = "";
    const child = spawn(process.execPath, args, { cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk) => {
        text += chunk;
        out.write(chunk);
      });
    child.on("close", (status) => out.end(() => resolve({ status, output: text, verdict: text.trim().split("\n").reverse().find((line) => /READY FOR REVIEW|NOT READY/.test(line)) ?? null })));
  });

/** Every frame of every canvas the copy declares, with the words its picture recorded. */
async function framesOf(root) {
  const { screensFor } = await import("../dump-screens.mjs");
  const canvasDir = path.join(root, "design-canvas");
  const canvases = path.join(canvasDir, "project", "canvases");
  const slugs = existsSync(canvases) ? readdirSync(canvases).filter((one) => one.endsWith(".ts")).map((one) => one.slice(0, -3)) : [];
  const frames = [];
  for (const slug of slugs.filter((one) => one !== "design-system")) {
    let shots = [];
    try {
      const manifest = readJson(path.join(canvasDir, "shots", slug, "manifest.json"));
      shots = Array.isArray(manifest.shots) ? manifest.shots : Object.entries(manifest.shots ?? {}).map(([screenId, one]) => ({ screenId, ...one }));
    } catch {
      /* Not photographed. */
    }
    for (const screen of (await screensFor(canvasDir, slug)).screens) {
      const shot = shots.find((one) => one.screenId === screen.id);
      frames.push({ canvas: slug, id: screen.id, route: screen.route, device: screen.device ?? "desktop", photographed: Boolean(shot), words: (shot?.words ?? []).join("\n"), claims: shot?.claimsVerified ?? null });
    }
  }
  return frames;
}

/** The phone frames whose words hold every one of `words`. */
const showing = (frames, words) => frames.filter((one) => one.photographed && words.every((word) => one.words.includes(word)));

/** The Design System's sets and the Cleanup tab's items, as the copy's run left them. */
function systemOf(root) {
  const canvasDir = path.join(root, "design-canvas");
  const file = path.join(canvasDir, "shots", "_system", "manifest.json");
  const sets = existsSync(file) ? (readJson(file).sets ?? []) : null;
  const cleanupFile = path.join(canvasDir, "generated", "cleanup.json");
  const cleanup = existsSync(cleanupFile) ? readJson(cleanupFile) : null;
  return { sets, items: cleanup === null ? null : Array.isArray(cleanup) ? cleanup : (cleanup.items ?? []) };
}
const squash = (text) => String(text).toLowerCase().replace(/[^a-z0-9]/g, "");
const rowsOf = (set) => (set.blocks ?? []).flatMap((block) => (block.rows ?? []).map((row) => `${row.id} ${row.label}`));
const columnsOf = (set) => (set.blocks ?? []).flatMap((block) => (block.columns ?? []).map((column) => (typeof column === "string" ? column : (column.id ?? column.label))));

/** The app driver the canvas uses on the copy (the iPhone adapter's), opened on the canvas's phone. */
async function appDriver(root, settings) {
  const { adapterFor } = await import("../platforms/index.mjs");
  const { deviceFor } = await import("../device/index.mjs");
  const adapter = await adapterFor(root);
  assert.equal(typeof adapter?.openDriver, "function", "the iPhone adapter opens a driver");
  const device = deviceFor(settings, "ios");
  const driver = await adapter.openDriver({ platform: "ios", root, settings, device });
  await driver.prepare();
  return { driver, device };
}

/** Opens one address with its rules, runs its steps, and returns the words on screen and the marks in the tree. */
async function reach(driver, { address, network, steps = [] }) {
  const { runDeviceSteps } = await import("../device-steps.mjs");
  const { surfaceText } = await import("../drivers/tree.mjs");
  const opened = await driver.open({ address, network, fresh: true });
  assert.equal(opened.ok, true, `open ${address}: ${opened.why}`);
  if (steps.length > 0) await runDeviceSteps(driver, steps);
  await driver.idle({ ms: 600 });
  const tree = await driver.tree();
  return { text: surfaceText(tree), marks: new Set((tree?.nodes ?? []).flatMap((node) => [node.id, node.tag]).filter(Boolean)) };
}

const WELCOME = { closeWelcome: "Get started" };

/* ------------------------------------------------------------------ end to end: the SwiftUI shop */

test("swiftui-shop end to end: installed, snapped, its states and link opened, a round of two options, its Design System", { skip: E2E, timeout: 90 * 60_000 }, async (t) => {
  const root = teamCopy(t, "swiftui-shop");
  const log = (what) => `${root}-${what}.log`;
  const server = await shopServer();
  let phone = null;
  try {
    const installed = install(root);
    await t.test("the install writes the project's settings, five links in the synchronized folder and the one start line", () => {
      assert.deepEqual(installed.xcode, { project: "SwiftUIShop.xcodeproj", scheme: "SwiftUIShop", appFolder: "SwiftUIShop", urlScheme: "shopfixture" });
      assert.equal(installed.simulator.driver, "xcuitest");
      assert.equal(installed.simulator.bundleId, SHOP_ID);
      const links = readdirSync(path.join(root, "SwiftUIShop", "DesignCanvas")).sort();
      assert.deepEqual(links, ["DesignCanvas.swift", "DesignCanvasOptions.swift", "DesignCanvasRoutes.swift", "DesignCanvasSpecimens.swift", "DesignCanvasStates.swift"]);
      for (const one of links) assert.ok(lstatSync(path.join(root, "SwiftUIShop", "DesignCanvas", one)).isSymbolicLink(), `${one} is a link`);
      assert.match(read(path.join(root, "SwiftUIShop", "ShopApp.swift")), /^\s*init\(\) \{ DesignCanvas\.start\(\) \} \/\/ design-canvas:local$/m);
      assert.equal(read(path.join(root, "SwiftUIShop.xcodeproj", "project.pbxproj")), read(path.join(SHOP, "SwiftUIShop.xcodeproj", "project.pbxproj")), "the project file is untouched");
      const changed = git(root, "status", "--porcelain", "--untracked-files=all").stdout.split("\n").filter(Boolean);
      assert.deepEqual(changed.filter((line) => /design-canvas\/|DesignCanvas\//.test(line)), [], "nothing of the canvas shows as a change to commit");
    });

    applyWork(root, "swiftui-shop");
    phone = await canvasPhone();
    t.diagnostic(`the canvas's phone: ${phone.udid}${phone.started ? " (booted by this run)" : " (was running)"}`);
    const settings = usePhone(root, phone.udid);

    /* The app driver first: the states, the link and the data rules the frames rely on, each opened as Open opens a frame. */
    const { driver, device } = await appDriver(root, settings);
    try {
      await t.test("the app's data: the server's orders, then held, empty and failed by the frame's rules", async () => {
        assert.match((await reach(driver, { address: "/", steps: [WELCOME] })).text, /Order 1001[\s\S]*Order 1003|Order 1003[\s\S]*Order 1001/);
        assert.match((await reach(driver, { address: "/", network: [{ hold: "/api/orders" }], steps: [WELCOME] })).text, /Loading orders/);
        assert.match((await reach(driver, { address: "/", network: [{ answer: "/api/orders", data: [] }], steps: [WELCOME] })).text, /No orders yet/);
        assert.match((await reach(driver, { address: "/", network: [{ fail: "/api/orders" }], steps: [WELCOME] })).text, /Could not load orders/);
      });
      await t.test("the link shopfixture://orders/1 opens order 1001, and its Reorder is aborted before the server", async () => {
        const before = server.seen.writes;
        const detail = await reach(driver, { address: "/orders/1", steps: [WELCOME] });
        assert.match(detail.text, /Order details[\s\S]*Order 1001/);
        const reordered = await reach(driver, { address: "/orders/1", steps: [WELCOME, { click: "Reorder" }, { waitText: "Could not reorder" }] });
        assert.match(reordered.text, /Could not reorder/);
        assert.equal(server.seen.writes, before, "no POST reached the server");
      });
      await t.test("the confirmation dialog, the menu, the sheet: each reached by presses", async () => {
        assert.match((await reach(driver, { address: "/orders/1", steps: [WELCOME, { click: "Cancel order" }, { waitText: "Cancel this order?" }] })).text, /You can't undo this/);
        assert.match((await reach(driver, { address: "/", steps: [WELCOME, { click: "Sort" }, { waitText: "Oldest first" }] })).text, /Newest first/);
        assert.match((await reach(driver, { address: "/", steps: [WELCOME, { click: "Account" }, { click: "Edit profile" }, { waitText: "Your name" }] })).text, /Edit profile/);
      });
      await t.test("the signed-out state pins before the first view; a state the file does not know is marked", async () => {
        const out = await reach(driver, { address: "/?canvas=signed-out", steps: [WELCOME, { click: "Account" }] });
        assert.match(out.text, /You are signed out/);
        assert.ok(out.marks.has("canvas-pinned"), `the pinned mark; marks: ${[...out.marks].filter((one) => one.startsWith("canvas")).join(", ")}`);
        assert.ok((await reach(driver, { address: "/?canvas=no-such-state" })).marks.has("canvas-pinned:unknown"));
        assert.doesNotMatch((await reach(driver, { address: "/?canvas=returning" })).text, /Welcome to Shop/, "a returning person never sees the welcome sheet");
      });
      await t.test("the SwiftData store is put back after a press changed it", async () => {
        const { snapshotData, restoreData } = await import("../ios/sandbox.mjs");
        await reach(driver, { address: "/", steps: [WELCOME, { click: "Account" }] });
        await device.terminate(SHOP_ID);
        await snapshotData({ root, device, appId: SHOP_ID });
        const edited = await reach(driver, {
          address: "/",
          steps: [WELCOME, { click: "Account" }, { click: "Edit profile" }, { fill: "Name", with: " Kim" }, { click: "Save" }, { waitText: "Sam Lee Kim" }],
        });
        assert.match(edited.text, /Sam Lee Kim/);
        await device.terminate(SHOP_ID);
        await restoreData({ root, device, appId: SHOP_ID });
        const back = await reach(driver, { address: "/", steps: [WELCOME, { click: "Account" }] });
        assert.match(back.text, /Sam Lee/);
        assert.doesNotMatch(back.text, /Sam Lee Kim/, "the edit is gone");
      });
    } finally {
      await driver.close();
    }

    const snapped = await run([toolFile("snap.mjs"), "--phone", "--project", root], { cwd: root, log: log("snap-1") });
    t.diagnostic(`snap --phone exited ${snapped.status}: ${snapped.verdict ?? snapped.output.trim().split("\n").at(-1)}`);
    const frames = (await framesOf(root)).filter((one) => one.device === "phone");
    t.diagnostic(`phone frames: ${frames.length}, photographed ${frames.filter((one) => one.photographed).length}`);

    await t.test("the explorer photographs both tabs, the order, its dialog, the alert, the menu and the sheet, the welcome sheet closed", () => {
      const wanted = {
        "the orders list": ["Orders", "Order 1001", "Order 1002"],
        "the order's page (a push)": ["Order details", "Summary", "Reorder"],
        "the cancel dialog": ["Cancel this order?"],
        "the reorder's alert, its write aborted": ["Could not reorder"],
        "the sort menu": ["Newest first", "Oldest first"],
        "the Account tab": ["Account", "Sam Lee"],
        "the edit sheet": ["Edit profile", "Name", "Email"],
        "the list loading": ["Loading orders"],
        "the list empty": ["No orders yet"],
        "the list failed": ["Could not load orders"],
      };
      const missing = Object.entries(wanted).filter(([, words]) => showing(frames, words).length === 0).map(([name]) => name);
      assert.deepEqual(missing, [], `no phone frame shows ${missing.join(", ")}; frames: ${frames.map((one) => one.id).join(", ")}`);
      assert.deepEqual(showing(frames, ["Order 1001"]).filter((one) => one.words.includes("Welcome to Shop")).map((one) => one.id), [], "no list frame is under the welcome sheet");
      assert.equal(showing(frames, ["Added to your cart"]).length, 0, "no frame shows a write that reached the server");
      assert.equal(server.seen.writes, 0, "no POST reached the server during the run");
    });
    await t.test("the check passes with Open proved on the phone", () => {
      assert.equal(snapped.verdict && /READY FOR REVIEW/.test(snapped.verdict), true, `snap's verdict: ${snapped.verdict}; see ${log("snap-1")}`);
      assert.ok(frames.filter((one) => one.photographed).every((one) => one.claims !== false), "every photographed frame's words were checked in the tree");
    });

    withGo(root, "orders");
    withBeside(root, "orders");
    const round = await run([toolFile("snap.mjs"), "--explore", "orders", "--project", root], { cwd: root, log: log("round") });
    t.diagnostic(`snap --explore orders exited ${round.status}: ${round.verdict ?? round.output.trim().split("\n").at(-1)}`);
    await t.test("the round draws both options inside the real order page, through the slot", async () => {
      const optionFrames = (await framesOf(root)).filter((one) => /explore=orders\/summary\//.test(one.route ?? ""));
      const keys = optionFrames.filter((one) => one.photographed).map((one) => /explore=orders\/summary\/([^&]+)/.exec(one.route)[1]).sort();
      assert.deepEqual(keys, ["1-compact", "2-itemized"], `option frames: ${optionFrames.map((one) => one.route).join(", ")}`);
      const compact = optionFrames.find((one) => one.route.includes("1-compact"));
      const itemized = optionFrames.find((one) => one.route.includes("2-itemized"));
      assert.match(compact.words, /3 items/, "the compact option, with order 1001's items handed through the slot's props");
      assert.match(itemized.words, /Quantity 2/, "the itemized option");
      for (const one of [compact, itemized]) assert.match(one.words, /Order details/, "drawn inside the order's page, under its navigation bar");
      assert.match(round.verdict ?? "", /READY FOR REVIEW/, `the round's verdict: ${round.verdict}; see ${log("round")}`);
    });

    const system = await run([toolFile("snap.mjs"), "--phone", "--system-scope", "all", "--project", root], { cwd: root, log: log("snap-system") });
    t.diagnostic(`snap --system-scope all exited ${system.status}: ${system.verdict ?? system.output.trim().split("\n").at(-1)}`);
    await t.test("the Design System has the four parts, PrimaryButton's kinds and busy state, with the Dark and Large text columns", () => {
      const { sets } = systemOf(root);
      assert.ok(sets, "the Design System was photographed (shots/_system/manifest.json)");
      const named = (name) => sets.find((set) => squash(set.part ?? set.name) === squash(name) || squash(set.name).includes(squash(name)));
      for (const name of ["PrimaryButton", "FieldRow", "BadgeView", "CardView"]) assert.ok(named(name), `a set for ${name}; the sets: ${sets.map((set) => set.name).join(", ")}`);
      const rows = rowsOf(named("PrimaryButton"));
      for (const kind of ["primary", "secondary", "destructive"]) assert.ok(rows.some((row) => row.toLowerCase().includes(kind)), `PrimaryButton ${kind}: ${rows.join(", ")}`);
      const columns = columnsOf(named("PrimaryButton")).map((one) => String(one).toLowerCase());
      for (const column of ["busy", "disabled", "dark", "large-text"]) assert.ok(columns.some((one) => one.includes(column.split("-")[0])), `the ${column} column: ${columns.join(", ")}`);
      const pictures = (named("PrimaryButton").blocks ?? []).flatMap((block) => Object.values(block.cells ?? {})).filter((cell) => cell.hash);
      assert.ok(pictures.length >= 6, `PrimaryButton's cells are photographed: ${pictures.length}`);
    });
    await t.test("the Cleanup tab lists GhostButton as a look-alike of PrimaryButton, and the Sign in button drawn by hand", () => {
      const { items } = systemOf(root);
      assert.ok(items, "the setup cleanup ran (generated/cleanup.json)");
      const said = items.map((one) => `${one.kind}: ${one.title}`).join("; ");
      assert.ok(items.some((one) => one.kind === "alike" && /ghost/i.test(one.title) && /primary/i.test(one.title)), `an "alike" item names GhostButton and PrimaryButton; the items: ${said || "none"}`);
      assert.ok(
        items.some((one) => one.kind === "copies" && /button/i.test(one.title) && JSON.stringify(one).includes("AccountView.swift")),
        `a "copies" item names the raw Button of AccountView.swift; the items: ${said || "none"}`,
      );
    });
  } finally {
    stopCanvasServer(root);
    await server.close();
    await phone?.shutdown();
  }
});

/* ------------------------------------------------------------------ end to end: the UIKit settings app */

test("uikit-settings end to end: installed into an older project, snapped, a round of two options in its CanvasSlotView, its Design System", { skip: E2E, timeout: 60 * 60_000 }, async (t) => {
  const root = teamCopy(t, "uikit-settings");
  const log = (what) => `${root}-${what}.log`;
  let phone = null;
  try {
    const installed = install(root);
    await t.test("the install adds the links to the project file in marked lines, and the start line to the app delegate", () => {
      assert.deepEqual(installed.xcode, { project: "UIKitSettings.xcodeproj", scheme: "UIKitSettings" });
      assert.equal(installed.simulator.bundleId, SETTINGS_ID);
      const links = readdirSync(path.join(root, "design-canvas", "ios", "app")).sort();
      assert.equal(links.length, 5, `five links in design-canvas/ios/app: ${links.join(", ")}`);
      const project = read(path.join(root, "UIKitSettings.xcodeproj", "project.pbxproj"));
      const original = read(path.join(SETTINGS, "UIKitSettings.xcodeproj", "project.pbxproj")).split("\n");
      const added = project.split("\n").filter((line) => !original.includes(line));
      assert.ok(added.length >= 17, `five file references, five build files, one group and its places: ${added.length} lines added`);
      assert.deepEqual(added.filter((line) => !line.endsWith("/* design-canvas:local */")), [], "every added line is marked local");
      assert.match(read(path.join(root, "UIKitSettings", "AppDelegate.swift")), /didFinishLaunchingWithOptions[^\n]*\{\n\s*DesignCanvas\.start\(\) \/\/ design-canvas:local\n/);
    });

    applyWork(root, "uikit-settings");
    phone = await canvasPhone();
    usePhone(root, phone.udid);

    const snapped = await run([toolFile("snap.mjs"), "--phone", "--project", root], { cwd: root, log: log("snap-1") });
    t.diagnostic(`snap --phone exited ${snapped.status}: ${snapped.verdict ?? snapped.output.trim().split("\n").at(-1)}`);
    const frames = (await framesOf(root)).filter((one) => one.device === "phone");
    await t.test("the table, the pushed About page and the sign-out alert are photographed", () => {
      const wanted = {
        "the settings table": ["Settings", "Free plan", "Order updates", "Sam Lee"],
        "the About page (a push)": ["About", "Version 1.0"],
        "the sign-out alert": ["Sign out?", "You can sign in again at any time"],
      };
      const missing = Object.entries(wanted).filter(([, words]) => showing(frames, words).length === 0).map(([name]) => name);
      assert.deepEqual(missing, [], `no phone frame shows ${missing.join(", ")}; frames: ${frames.map((one) => one.id).join(", ")}`);
      assert.match(snapped.verdict ?? "", /READY FOR REVIEW/, `snap's verdict: ${snapped.verdict}; see ${log("snap-1")}`);
    });

    withGo(root, "settings");
    withBeside(root, "settings");
    const round = await run([toolFile("snap.mjs"), "--explore", "settings", "--project", root], { cwd: root, log: log("round") });
    t.diagnostic(`snap --explore settings exited ${round.status}: ${round.verdict ?? round.output.trim().split("\n").at(-1)}`);
    await t.test("both SwiftUI options are hosted in the table's header by CanvasSlotView", async () => {
      const optionFrames = (await framesOf(root)).filter((one) => /explore=settings\/plan\//.test(one.route ?? "") && one.photographed);
      const meter = optionFrames.find((one) => one.route.includes("1-meter"));
      const quiet = optionFrames.find((one) => one.route.includes("2-quiet"));
      assert.ok(meter && quiet, `both options photographed: ${optionFrames.map((one) => one.route).join(", ")}`);
      assert.match(meter.words, /2 GB of 5 GB used/, "the meter, with the slot's props");
      assert.match(quiet.words, /Free plan, 2 GB of 5 GB used/);
      for (const one of [meter, quiet]) {
        assert.match(one.words, /Order updates/, "the real table around the option");
        assert.doesNotMatch(one.words, /Upgrade/, "the banner it replaces is gone");
      }
      assert.match(round.verdict ?? "", /READY FOR REVIEW/, `the round's verdict: ${round.verdict}; see ${log("round")}`);
    });

    const system = await run([toolFile("snap.mjs"), "--phone", "--system-scope", "all", "--project", root], { cwd: root, log: log("snap-system") });
    t.diagnostic(`snap --system-scope all exited ${system.status}: ${system.verdict ?? system.output.trim().split("\n").at(-1)}`);
    await t.test("the Design System draws the UIKit parts alone: ActionButton's two styles and the plan banner", () => {
      const { sets } = systemOf(root);
      assert.ok(sets, "the Design System was photographed (shots/_system/manifest.json)");
      const named = (name) => sets.find((set) => squash(set.part ?? set.name) === squash(name) || squash(set.name).includes(squash(name)));
      const button = named("ActionButton");
      assert.ok(button, `a set for ActionButton; the sets: ${sets.map((set) => set.name).join(", ")}`);
      const rows = rowsOf(button);
      for (const style of ["primary", "secondary"]) assert.ok(rows.some((row) => row.toLowerCase().includes(style)), `ActionButton ${style}: ${rows.join(", ")}`);
      assert.ok(named("PlanBannerView"), "a set for the plan banner");
    });
  } finally {
    stopCanvasServer(root);
    await phone?.shutdown();
  }
});
