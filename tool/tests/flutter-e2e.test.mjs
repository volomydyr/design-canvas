/**
 * The Flutter fixture (tool/tests/fixtures/flutter-app/): the Android fixture's app again in Flutter with go_router, read by the
 * skill without the Flutter SDK, and run end to end on a phone once a run is asked for.
 *
 *   node --test tool/tests/flutter-e2e.test.mjs                        the source checks: no SDK, seconds
 *   CANVAS_FLUTTER_E2E=1 node --test tool/tests/flutter-e2e.test.mjs   then the run on one phone (run it alone, once per phone)
 *
 * The app: /trips (Upcoming and Past tabs, a search field that filters, a Sort bottom sheet, a Clear past trips dialog and, pinned
 * `empty`, the no-trips page), /trips/:id (one trip, with a disabled Check in button; also opened by the link
 * fixture://open/trips/<id>, whose path go_router reads), /settings (two switches, a text field, and a Sign out ElevatedButton
 * styled to look exactly like the app's primary button) and /settings/notifications (three switches and a PillButton). Its parts:
 * AppButton (variant primary or secondary, size medium or small, loading, expand), AppTextField, StatusBadge (tone) and PillButton,
 * which extends AppButton (the counterpart of the Android fixture's MaterialButton subclass). Data is plain and made up, kept in
 * one object (no server). Only lib/, pubspec.yaml and the Android manifest (the link) are kept: `flutter create` writes the rest.
 *
 * Its canvas seed (flutter-app/.canvas-seed/, laid by fixtures/device-records/canvas-seed.mjs): the pinned `empty` state, the
 * question map of the `trips` canvas (a slot question on the list's header and a standalone one, two options each, as Dart files)
 * and the slot's local lines, whose import names design_canvas.dart by the absolute address the adapter writes.
 *
 * Source checks (no SDK). The adapter's files (tool/platforms/flutter.mjs, tool/lang/dart.mjs) are read when present; until they
 * are, those checks are skipped with that reason.
 *   - detection, the Dart index (parts, variant props, switches, uses, the part that extends a part, the raw controls each file
 *     draws by hand), the routes, and the install plan
 *   - the seed: its slot line names the element once the lines are in, the map passes the map check, and every option passes
 *     the adapter's option check
 *   - the hand-made answers of the canvas's extensions under fixtures/device-records/flutter-app/ (semantics and drawn widgets in
 *     their documented shape, to be replaced by recordings from this app), read through the flutter driver's parsers
 *
 * End to end (CANVAS_FLUTTER_E2E=1). Needs flutter on PATH and one phone: CANVAS_FLUTTER_DEVICE, a device id `flutter devices`
 * lists (an iPhone simulator's UDID by default decision, or an Android emulator's serial with CANVAS_FLUTTER_PLATFORM=android),
 * already booted. The run copies the app to ~/design-canvas-lab/fixtures/flutter-app-<n>/ (CANVAS_FLUTTER_E2E_DIR names another
 * folder), writes its platform folders with `flutter create`, registers the link's scheme on iOS, commits it, installs this skill,
 * lays the seed, and starts the app the way the canvas's README says (flutter run -t design-canvas/flutter/canvas_main.dart with
 * the pid and VM service files). Then:
 *   - the flutter driver opens /trips pinned empty and reads "No trips yet" with the canvas-pinned mark, /trips/2 with Check in
 *     disabled, and /settings, whose drawn widgets name the Sign out button as a hand-drawn button; the answers it read are
 *     written to <copy>-records/ to replace the hand-made ones
 *   - snap photographs the app's pages and, asked for it, the Design System; snap --explore trips photographs both questions'
 *     options, the header options inside the real list, after a hot restart brings the new options in
 * The flutter run it started is stopped at the end; the copy, its logs and the records stay for reading.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { drawnPartNames } from "../drawn-parts.mjs";
import { drewOf, flutterTree } from "../drivers/flutter.mjs";
import { findTarget, readTreeClaims } from "../drivers/tree.mjs";
import { platformOf } from "../stack.mjs";
import { copyApp, laySeed, seedOf, slotLineAfter } from "./fixtures/device-records/canvas-seed.mjs";
import { withBeside, withGo } from "./plan-fixture.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, "..", "..");
const FIXTURE = path.join(HERE, "fixtures", "flutter-app");
const RECORDS = path.join(HERE, "fixtures", "device-records", "flutter-app");
const RUNTIME = path.join(SKILL, "stubs", "flutter", "design_canvas.dart");

/** The adapter's two files, when this copy of the skill has them. */
async function loadAdapter() {
  try {
    const [dart, flutter] = await Promise.all([import("../lang/dart.mjs"), import("../platforms/flutter.mjs")]);
    return { dart, flutter };
  } catch (error) {
    if (error?.code === "ERR_MODULE_NOT_FOUND") return null;
    throw error;
  }
}
const adapter = await loadAdapter();
const NO_ADAPTER = adapter ? false : "waits for the Flutter adapter (tool/platforms/flutter.mjs and tool/lang/dart.mjs)";

const scratch = [];
after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});
const scratchDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-flutter-fixture-"));
  scratch.push(dir);
  return dir;
};
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const record = (name) => readJson(path.join(RECORDS, name));
const dartText = () =>
  readdirSync(path.join(FIXTURE, "lib"), { recursive: true })
    .filter((one) => one.endsWith(".dart"))
    .map((one) => readFileSync(path.join(FIXTURE, "lib", one), "utf8"))
    .join("\n");

/** A copy of the app with the canvas's in-app file where the install puts it and the seed laid: what a round reads. */
function seededCopy() {
  const root = copyApp(FIXTURE, path.join(scratchDir(), "app"));
  mkdirSync(path.join(root, "design-canvas", "flutter"), { recursive: true });
  cpSync(RUNTIME, path.join(root, "design-canvas", "flutter", "design_canvas.dart"));
  laySeed(FIXTURE, root, { importLine: adapter ? adapter.flutter.slotImportLine(root) : "import 'design_canvas.dart'; // design-canvas:local" });
  return root;
}

/* ------------------------------------------------------------------ source checks */

test("the fixture is a Flutter app: pubspec.yaml depends on the Flutter SDK, its Android folder notwithstanding", () => {
  const found = platformOf(FIXTURE);
  assert.equal(found?.platform, "flutter", JSON.stringify(found));
});

test("the Dart index finds the app's parts, their variants and switches, the part built on a part, and nothing that is a screen", { skip: NO_ADAPTER }, () => {
  const index = adapter.dart.dartIndex(FIXTURE);
  const parts = Object.fromEntries(Object.values(index.components).flatMap((entry) => Object.entries(entry.dart.parts)));
  assert.deepEqual(Object.keys(parts).sort(), ["AppButton", "AppTextField", "PillButton", "StatusBadge"]);

  assert.deepEqual(parts.AppButton.props, { variant: ["primary", "secondary"], size: ["medium", "small"] });
  assert.deepEqual(parts.AppButton.switches, ["loading", "expand"]);
  assert.equal(parts.AppButton.uses, 7, "Settings, Sort, Clear past trips, Keep them and Clear on the list; Check in; Notification settings");
  assert.deepEqual(parts.StatusBadge.props, { tone: ["neutral", "success", "warning"] });
  assert.deepEqual(parts.AppTextField.switches, ["enabled"]);
  assert.equal(parts.PillButton.base, "AppButton");
  assert.deepEqual(index.components["lib/widgets/pill_button.dart"].importedBy, ["lib/screens/notification_settings_screen.dart"]);

  for (const name of ["TripsApp", "TripsScreen", "TripDetailScreen", "SettingsScreen", "NotificationSettingsScreen", "_TripsHeader", "_TripRow"]) assert.ok(!parts[name], `${name} is no part`);
  assert.deepEqual(Object.keys(index.raw["lib/screens/settings_screen.dart"]), ["ElevatedButton"], "the settings screen draws its Sign out button by hand");
  assert.deepEqual(Object.keys(index.raw["lib/screens/trips_screen.dart"]).sort(), ["AlertDialog", "showModalBottomSheet"]);
});

test(
  "the settings screen's one hand-drawn ElevatedButton counts once",
  { skip: NO_ADAPTER, todo: "the raw-control count reads ElevatedButton.styleFrom( (a style helper) as a second ElevatedButton" },
  () => {
    assert.deepEqual(adapter.dart.dartIndex(FIXTURE).raw["lib/screens/settings_screen.dart"], { ElevatedButton: 1 });
  },
);

test("the routes: go_router's pages, nested ones joined under their parent", { skip: NO_ADAPTER }, () => {
  const routes = adapter.dart.dartRoutes(FIXTURE).map((one) => one.route);
  for (const route of ["/settings", "/settings/notifications", "/trips", "/trips/:id"]) assert.ok(routes.includes(route), `${route} in ${routes.join(", ")}`);
});

test(
  "a GoRoute that only redirects is no page",
  { skip: NO_ADAPTER, todo: "dartRoutes lists every GoRoute path, so '/' (a redirect to /trips with no builder) is offered as a page of its own" },
  () => {
    assert.ok(!adapter.dart.dartRoutes(FIXTURE).some((one) => one.route === "/"));
  },
);

test("the install plan: the entrypoint starts this app's main, nothing in lib/ changes, the flutter driver on the iPhone", { skip: NO_ADAPTER }, () => {
  const { flutter } = adapter;
  const main = flutter.canvasMainText(FIXTURE, SKILL);
  assert.deepEqual(main.problems, []);
  assert.match(main.text, /^import 'package:trips\/main\.dart' as app;$/m);
  const plan = flutter.installPlan({ root: FIXTURE, skill: SKILL, needs: { pin: true }, fresh: true });
  assert.deepEqual(plan.localLines, [], "no line goes into lib/");
  assert.deepEqual(plan.settings, { simulator: { driver: "flutter" } });
  assert.deepEqual(
    plan.files.map((one) => one.path),
    ["design-canvas/flutter/design_canvas.dart", "design-canvas/flutter/canvas_main.dart", "design-canvas/generated/explore.dart", "design-canvas/project/states.dart", "design-canvas/README.md"],
  );
  assert.ok(plan.todo.some((one) => /flutter run -d .* -t design-canvas\/flutter\/canvas_main\.dart --pid-file design-canvas\/rounds\/flutter\.pid --vmservice-out-file design-canvas\/rounds\/vm-service\.txt/.test(one)));
});

test("the seed: the slot line names the trips header once its import and its two lines are in", { skip: NO_ADAPTER }, () => {
  const map = readJson(path.join(FIXTURE, ".canvas-seed", "project", "explore", "trips", "map.json"));
  const [wrap] = seedOf(FIXTURE).wrap;
  const slot = map.questions.find((one) => one.id === "header").slot;
  assert.equal(slot, `${wrap.file}:${slotLineAfter(FIXTURE, wrap, { importLine: adapter.flutter.slotImportLine(FIXTURE) })}`);
  const root = seededCopy();
  const lines = readFileSync(path.join(root, wrap.file), "utf8").split("\n");
  const at = Number(slot.split(":").pop());
  assert.equal(lines[at - 1], wrap.line);
  assert.match(lines[at - 2], /CanvasSlot\(name: 'trips\/header', props: <String, Object\?>\{.*\}, child: \/\/ design-canvas:local$/);
  assert.match(lines[at], /^\s*\), \/\/ design-canvas:local$/);
  const imports = lines.filter((line) => line.startsWith("import "));
  assert.equal(imports.at(-1), adapter.flutter.slotImportLine(root), "the slot's import comes after the file's own imports");
});

test("the seed passes the map check and every option passes the Flutter option check", { skip: NO_ADAPTER }, async () => {
  const [{ adapterFor }, { mapProblems }, { lintCanvas }] = await Promise.all([import("../platforms/index.mjs"), import("../explore-map.mjs"), import("../option-lint.mjs")]);
  const root = seededCopy();
  const canvasDir = path.join(root, "design-canvas");
  const map = readJson(path.join(canvasDir, "project", "explore", "trips", "map.json"));
  const platform = await adapterFor(root, { settings: {} });
  assert.equal(platform.platform, "flutter");
  assert.deepEqual(mapProblems(map, { root, slug: "trips", adapter: platform, settings: {} }), []);
  const linted = await lintCanvas({ root, canvasDir, slug: "trips", map, adapter: platform });
  assert.deepEqual(linted.problems, []);
  assert.deepEqual(linted.options.map((one) => `${one.question}/${one.id}: ${one.states.join(",")}`).sort(), [
    "first-trip/1-checklist: default",
    "first-trip/2-pick-a-city: default",
    "header/1-next-trip: default",
    "header/2-count-badges: default",
  ]);
});

test("the semantics on the list: the words its frames claim, the tabs, the search field, the rows", () => {
  const tree = flutterTree(record("trips.semantics.json"));
  assert.equal(tree.route, "/trips");
  assert.deepEqual(tree.surfaces, [], "the page's own route is no surface");
  assert.ok(readTreeClaims(tree, { claims: ["Your trips", "3 upcoming, 2 past", "Kyoto, Japan"] }).met);
  assert.deepEqual(
    tree.nodes.filter((one) => one.role === "tab").map((one) => [one.label.split("\n")[0], one.selected]),
    [["Upcoming", true], ["Past", false]],
  );
  assert.ok(findTarget(tree, { name: "Search trips", kind: "field" }).node, "the search field by its label");
  for (const name of ["Sort", "Settings"]) assert.ok(findTarget(tree, { name }).node, `a control named ${name}`);
  assert.ok(findTarget(tree, { name: "Kyoto, Japan\nBooked\nSep 3 to Sep 10" }).node, "a row is pressed by its whole label");

  const source = dartText();
  for (const words of ["Your trips", "Upcoming", "Past", "Search trips", "Sort", "Settings", "Sort trips", "Soonest first", "City name", "Check in", "Check-in opens 24 hours before departure", "No trips yet", "Trips you book or plan show up here", "Kyoto", "Gion guesthouse", "Home city", "Sign out"])
    assert.ok(source.includes(words), `the fixture's source holds "${words}"`);
});

test("the semantics: the pinned empty list, the sort sheet as an open surface, the disabled Check in", () => {
  const empty = flutterTree(record("trips-empty.semantics.json"));
  assert.ok(readTreeClaims(empty, { claims: ["No trips yet"], selector: "[data-canvas-pinned]" }).met);

  const sheet = flutterTree(record("trips-sort-sheet.semantics.json"));
  assert.deepEqual(sheet.surfaces.map((one) => one.role), ["sheet"]);
  const read = readTreeClaims(sheet, { claims: ["Sort trips", "Soonest first", "3 upcoming, 2 past"] });
  assert.deepEqual([...read.seen].sort(), ["Soonest first", "Sort trips"]);
  assert.deepEqual([...read.covered], ["3 upcoming, 2 past"], "the list behind the sheet is covered");
  assert.equal(findTarget(sheet, { name: "City name" }).node?.surface, 0);

  const detail = flutterTree(record("trip-detail.semantics.json"));
  assert.equal(detail.route, "/trips/2");
  const checkIn = detail.nodes.find((one) => one.label === "Check in");
  assert.equal(checkIn?.role, "button");
  assert.equal(checkIn.enabled, false);
  assert.deepEqual(checkIn.actions, []);
});

test("what the settings screen drew, joined with the Dart index: AppButton with its variant, and Sign out as a hand-drawn button", { skip: NO_ADAPTER }, () => {
  const system = {
    sets: [
      { id: "app-button", name: "App Button", source: "lib/widgets/app_button.dart" },
      { id: "app-text-field", name: "App Text Field", source: "lib/widgets/app_text_field.dart" },
    ],
  };
  const shot = drewOf(record("settings.drew.json"), { names: drawnPartNames(adapter.dart.dartIndex(FIXTURE), system) });
  assert.equal(shot.drew.AppButton.v[0].p.variant, "secondary");
  assert.deepEqual(shot.drew.AppButton.boxes, [{ x: 48, y: 960, w: 1110, h: 144 }], "boxes in picture pixels (3 per point)");
  assert.deepEqual(Object.keys(shot.parts).sort(), ["app-button", "app-text-field"]);
  assert.deepEqual(shot.copies.button?.map((one) => one.by), ["SettingsScreen"], "Sign out, and not the button inside AppButton");
  assert.equal(shot.copies["text field"], undefined, "the field inside AppTextField is the part's own");
});

/* ------------------------------------------------------------------ end to end on a phone */

const LAB = process.env.CANVAS_FLUTTER_E2E_DIR ? path.resolve(process.env.CANVAS_FLUTTER_E2E_DIR) : path.join(homedir(), "design-canvas-lab", "fixtures");
const PHONE = process.env.CANVAS_FLUTTER_DEVICE || null;
const ON = process.env.CANVAS_FLUTTER_PLATFORM === "android" ? "android" : "ios";
const which = (name) => spawnSync("/usr/bin/which", [name], { encoding: "utf8" }).stdout.trim() || null;
function missingTools() {
  const missing = [];
  if (!which("flutter")) missing.push("flutter on PATH");
  if (!PHONE) missing.push("CANVAS_FLUTTER_DEVICE (a booted phone's id from `flutter devices`)");
  if (ON === "android" && !which("adb")) missing.push("adb on PATH");
  if (!adapter) missing.push("the Flutter adapter's files");
  return missing.length > 0 ? `needs ${missing.join(", ")}` : false;
}
const E2E = process.env.CANVAS_FLUTTER_E2E === "1" ? missingTools() : "set CANVAS_FLUTTER_E2E=1 to run the fixture on a phone (run it alone)";

function nextCopy() {
  mkdirSync(LAB, { recursive: true });
  const taken = readdirSync(LAB)
    .map((name) => /^flutter-app-(\d+)$/.exec(name)?.[1])
    .filter(Boolean)
    .map(Number);
  return path.join(LAB, `flutter-app-${Math.max(0, ...taken) + 1}`);
}
const run = (command, args, { cwd, log }) =>
  new Promise((resolve) => {
    const out = createWriteStream(log);
    let text = "";
    const child = spawn(command, args, { cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk) => {
        text += chunk;
        out.write(chunk);
      });
    child.on("close", (status) => out.end(() => resolve({ status, output: text })));
  });
const lastLines = (text, n = 5) => String(text).trim().split("\n").slice(-n).join("\n");
const until = async (check, ms, every = 1_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await new Promise((done) => setTimeout(done, every));
  }
  return false;
};

test("end to end on a phone: install, the driver on the running app, snap, the Design System and the exploration", { skip: E2E, timeout: 90 * 60_000 }, async (t) => {
  const root = nextCopy();
  const records = `${root}-records`;
  mkdirSync(records, { recursive: true });
  t.diagnostic(`the copy: ${root} (on ${ON}, ${PHONE}); its logs beside it; the extensions' real answers: ${records}`);

  /* The project as its team has it: its platform folders written, the link's scheme on iOS, its packages, committed. */
  copyApp(FIXTURE, root);
  const flutter = (args) => spawnSync("flutter", args, { cwd: root, encoding: "utf8", timeout: 20 * 60_000, env: process.env });
  const created = flutter(["create", "--org", "com.example", "--project-name", "trips", "--platforms", "ios,android", "."]);
  assert.equal(created.status, 0, `flutter create failed: ${lastLines(created.stderr || created.stdout)}`);
  /* The template's widget test names the template's app, which this one is not. */
  rmSync(path.join(root, "test", "widget_test.dart"), { force: true });
  const plist = path.join(root, "ios", "Runner", "Info.plist");
  const scheme = spawnSync("plutil", ["-insert", "CFBundleURLTypes", "-json", '[{"CFBundleURLSchemes":["fixture"]}]', plist], { encoding: "utf8" });
  assert.equal(scheme.status, 0, `the link's scheme on iOS: ${scheme.stderr}`);
  const got = flutter(["pub", "get"]);
  assert.equal(got.status, 0, `flutter pub get failed: ${lastLines(got.stderr || got.stdout)}`);
  const git = (...args) => spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", ...args], { cwd: root, encoding: "utf8" });
  git("init", "-q");
  git("add", "-A");
  assert.equal(git("commit", "-qm", "Trips").status, 0, "the copy is committed");

  const installed = spawnSync(process.execPath, [path.join(SKILL, "scripts", "install-canvas.mjs"), "--target", root], { cwd: root, encoding: "utf8" });
  writeFileSync(`${root}-install.log`, `${installed.stdout}\n${installed.stderr}`);
  assert.equal(installed.status, 0, `the install failed: ${lastLines(installed.stderr || installed.stdout)}`);
  assert.equal(git("status", "--porcelain", "--", "lib").stdout.trim(), "", "the install changed nothing in lib/");
  laySeed(FIXTURE, root, { importLine: adapter.flutter.slotImportLine(root) });
  const settingsFile = path.join(root, "design-canvas", "settings.json");
  const settings = readJson(settingsFile);
  const phone = { ...(ON === "android" ? settings.emulator : settings.simulator), driver: "flutter", device: PHONE, ...(ON === "android" ? { app: "com.example.trips" } : {}) };
  if (ON === "android") {
    settings.emulator = phone;
    delete settings.simulator;
  } else settings.simulator = phone;
  writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`);

  /* The app, started as the canvas's README says: the canvas never builds a Flutter app itself. */
  const vmService = path.join(root, "design-canvas", "rounds", "vm-service.txt");
  mkdirSync(path.dirname(vmService), { recursive: true });
  const runLog = createWriteStream(`${root}-flutter-run.log`);
  const app = spawn(
    "flutter",
    ["run", "-d", PHONE, "-t", "design-canvas/flutter/canvas_main.dart", "--pid-file", "design-canvas/rounds/flutter.pid", "--vmservice-out-file", "design-canvas/rounds/vm-service.txt"],
    { cwd: root, env: process.env, stdio: ["pipe", "pipe", "pipe"] },
  );
  app.stdout.pipe(runLog);
  app.stderr.pipe(runLog);
  try {
    assert.ok(await until(() => existsSync(vmService) && readFileSync(vmService, "utf8").trim() !== "", 20 * 60_000), `flutter run wrote no VM service address (see ${root}-flutter-run.log)`);

    const [{ adapterFor }] = await Promise.all([import("../platforms/index.mjs")]);
    const platform = await adapterFor(root, { settings });
    const canvasDir = path.join(root, "design-canvas");
    const prepared = await platform.prepare({ root, settings, canvasDir });
    assert.ok(!prepared?.error, `prepare: ${prepared?.error}`);

    await t.test("the flutter driver on the running app: the pinned empty list, a trip, and what the settings screen drew", async () => {
      const driver = await platform.openDriver({ root, settings, device: { platform: ON } });
      const keep = (name, value) => writeFileSync(path.join(records, name), `${JSON.stringify(value, null, 2)}\n`);
      try {
        await driver.prepare();
        let opened = await driver.open({ address: "/trips?canvas=empty", network: [], fresh: true });
        assert.ok(opened.ok, opened.why);
        await driver.idle({ ms: 500 });
        const empty = await driver.tree();
        keep("trips-empty.tree.json", empty);
        assert.ok(readTreeClaims(empty, { claims: ["No trips yet"], selector: "[data-canvas-pinned]" }).met, JSON.stringify(empty.nodes.map((one) => one.label)));

        opened = await driver.open({ address: "/trips/2", network: [], fresh: true });
        assert.ok(opened.ok, opened.why);
        await driver.idle({ ms: 500 });
        const detail = await driver.tree();
        keep("trip-detail.tree.json", detail);
        assert.equal(detail.nodes.find((one) => one.label === "Check in")?.enabled, false);

        opened = await driver.open({ address: "/settings", network: [], fresh: true });
        assert.ok(opened.ok, opened.why);
        await driver.idle({ ms: 500 });
        const drew = await driver.drew?.();
        keep("settings.drew.json", drew);
        assert.ok(drew?.drew?.AppButton, `AppButton is drawn: ${Object.keys(drew?.drew ?? {}).join(", ")}`);
      } finally {
        await driver.close();
      }
    });

    for (const [name, args] of [
      ["snap", []],
      ["system", ["--system-scope", "all"]],
      ["explore", ["--explore", "trips"]],
    ]) {
      if (name === "explore") {
        withGo(root, "trips");
        withBeside(root, "trips");
      }
      const done = await run(process.execPath, [path.join(SKILL, "tool", "snap.mjs"), ...args, "--project", root], { cwd: root, log: `${root}-${name}.log` });
      t.diagnostic(`snap ${args.join(" ")} exited ${done.status}: ${lastLines(done.output, 1)}`);
    }
    const shots = (slug) => {
      try {
        const manifest = readJson(path.join(canvasDir, "shots", slug, "manifest.json"));
        return Array.isArray(manifest.shots) ? manifest.shots : Object.entries(manifest.shots ?? {}).map(([screenId, one]) => ({ screenId, ...one }));
      } catch {
        return [];
      }
    };
    const slugs = existsSync(path.join(canvasDir, "shots")) ? readdirSync(path.join(canvasDir, "shots")).filter((one) => !one.startsWith("_")) : [];
    const all = slugs.flatMap((slug) => shots(slug).map((one) => ({ slug, ...one, words: (one.words ?? []).join("\n") })));
    t.diagnostic(`frames photographed: ${all.length} on ${slugs.join(", ") || "no canvas"}`);

    await t.test("the app's pages are photographed: the list, a trip, the settings, the notification settings", () => {
      for (const words of [["Your trips", "Upcoming"], ["Check-in opens 24 hours before departure"], ["Trip reminders", "Sign out"], ["Text messages", "Save"]])
        assert.ok(all.some((one) => words.every((word) => one.words.includes(word))), `a frame shows ${words.join(" and ")}`);
    });

    await t.test("the Design System holds AppButton with both variants, drawn alone; Cleanup names the hand-drawn Sign out button", () => {
      const file = path.join(canvasDir, "shots", "_system", "manifest.json");
      assert.ok(existsSync(file), "the Design System was photographed");
      const button = (readJson(file).sets ?? []).find((set) => /app ?button/i.test(set.name));
      assert.ok(button, "an App Button set");
      const rows = (button.blocks ?? []).flatMap((block) => (block.rows ?? []).map((row) => `${row.id} ${row.label}`)).join(", ");
      assert.match(rows, /primary/i);
      assert.match(rows, /secondary/i);
      const cleanup = path.join(canvasDir, "generated", "cleanup.json");
      assert.ok(existsSync(cleanup), "the cleanup ran");
      const items = [readJson(cleanup)].flat().flatMap((read) => (Array.isArray(read) ? read : (read.items ?? [])));
      assert.ok(items.some((one) => one.kind === "copies" && /button/i.test(one.title)), `a copies item for the hand-drawn button: ${items.map((one) => `${one.kind}: ${one.title}`).join("; ")}`);
    });

    await t.test("the exploration: the header options inside the real list, the first-trip options on their own page", () => {
      const options = shots("trips").filter((one) => /header-|first-trip-/.test(one.screenId));
      for (const id of ["header-1-next-trip", "header-2-count-badges", "first-trip-1-checklist", "first-trip-2-pick-a-city"])
        assert.ok(options.some((one) => one.screenId.startsWith(id)), `${id} is photographed: ${options.map((one) => one.screenId).join(", ")}`);
      const nextTrip = options.find((one) => one.screenId.startsWith("header-1-next-trip"));
      assert.ok(nextTrip.words.includes("Next up") && nextTrip.words.includes("Upcoming"), "the option sits inside the real list, its tabs below it");
    });
  } finally {
    /* `q` is flutter run's own way to stop the app and itself. */
    app.stdin.write("q");
    await until(() => app.exitCode !== null, 30_000);
    if (app.exitCode === null) app.kill("SIGTERM");
  }
});
