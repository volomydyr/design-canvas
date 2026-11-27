/**
 * The Flutter adapter (`tool/platforms/flutter.mjs`) and the Dart reader it hands the component index (`tool/lang/dart.mjs`):
 * its option files and registry, its option check, the parts and routes it reads from lib/, its install plan (the canvas's own
 * entrypoint, the run command, the iPhone simulator as the default phone), its prepare step (a hot reload or a hot restart sent
 * to the running `flutter run`), the driver it opens (a frame after a `relaunchAfter` one starts the app again; a fresh frame only
 * rebuilds its root), the slot's import line, the Large text scale, and the in-app address parser's parity with the reference.
 *
 *   node --test tool/tests/flutter-adapter.test.mjs
 *
 * No Flutter SDK, no device: the projects are small scratch folders, the running app is a scripted driver. The one runtime proof
 * (the Dart parser run under `flutter test`) waits for the Flutter install: it runs only with CANVAS_FLUTTER_E2E=1 and
 * CANVAS_FLUTTER_APP naming a Flutter app in the lab.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { checkPlan } from "../../scripts/in-project.mjs";
import { buildIndex } from "../components.mjs";
import { deviceKindOf } from "../device/index.mjs";
import { parseCanvasAddress } from "../drivers/contract.mjs";
import { flutterRunCommand } from "../drivers/flutter.mjs";
import { checkDriver, driverNameOf } from "../drivers/index.mjs";
import { optionFiles, writeOptionRegistry } from "../explore-map.mjs";
import { dartIndex, dartRoutes, readDart } from "../lang/dart.mjs";
import { optionChecker, questionOfFile } from "../option-lint.mjs";
import { adapterFor } from "../platforms/index.mjs";
import flutterAdapter, { LARGE_TEXT_SCALE, RELOAD_RECORD, prepare, relaunching, slotImportLine } from "../platforms/flutter.mjs";
import { runPlan } from "../snap.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.dirname(HERE);
const SKILL = path.dirname(TOOL);
const STUBS = path.join(SKILL, "stubs", "flutter");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
/** A scratch project holding `files` (`rel` -> text), by its real path (macOS's temp folder is behind a link). */
function project(files = {}) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "flutter-adapter-")));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  return root;
}
function write(root, rel, text) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
}
const read = (root, rel) => readFileSync(path.join(root, rel), "utf8");

/* ------------------------------------------------------------------ a small Flutter app */

const PUBSPEC = `name: shop
description: A small shop.
environment:
  sdk: ^3.8.0
dependencies:
  flutter:
    sdk: flutter
  go_router: ^16.0.0
  intl: ^0.20.0
dev_dependencies:
  flutter_test:
    sdk: flutter
`;

const MAIN = `import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import 'screens/trips_screen.dart';

final router = GoRouter(
  routes: [
    GoRoute(
      path: '/',
      builder: (context, state) => const TripsScreen(),
      routes: [
        GoRoute(path: 'trips/:id', builder: (context, state) => const TripsScreen()),
      ],
    ),
    ShellRoute(
      builder: (context, state, child) => child,
      routes: [
        GoRoute(path: '/settings', builder: (context, state) => const TripsScreen()),
      ],
    ),
    // GoRoute(path: '/commented-out'),
  ],
);

void main() {
  runApp(const ShopApp());
}

class ShopApp extends StatelessWidget {
  const ShopApp({super.key});

  @override
  Widget build(BuildContext context) => MaterialApp.router(routerConfig: router);
}
`;

const BUTTON = `import 'package:flutter/material.dart';

enum ButtonVariant { primary, secondary }

enum Size {
  small('s'),
  large('l');

  const Size(this.code);
  final String code;
}

/// The one button of the shop. Primary for the main action of a screen.
@immutable
class AppButton extends StatelessWidget {
  const AppButton({super.key, required this.label, this.variant = ButtonVariant.primary, this.size = Size.small, this.loading = false, this.onPressed});

  final String label;
  final ButtonVariant variant;
  final Size size;
  final bool loading;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    return ElevatedButton(onPressed: onPressed, child: Text(label));
  }
}

/// A button with an icon before its words.
class IconAppButton extends AppButton {
  const IconAppButton({super.key, required super.label});
}

class _Ink extends StatelessWidget {
  const _Ink();

  @override
  Widget build(BuildContext context) => const SizedBox();
}
`;

const BADGE = `import 'package:flutter/material.dart';

enum Tone { info, warning, danger }

/// A small word on a colored ground: a trip's status.
class StatusBadge extends StatelessWidget {
  const StatusBadge(this.text, {super.key, this.tone = Tone.info});

  final String text;
  final Tone tone;

  @override
  Widget build(BuildContext context) => Text(text);
}

class SearchField extends StatefulWidget {
  const SearchField({super.key, this.hint});

  final String? hint;

  @override
  State<SearchField> createState() => _SearchFieldState();
}

class _SearchFieldState extends State<SearchField> {
  @override
  Widget build(BuildContext context) => TextField(decoration: InputDecoration(hintText: widget.hint));
}
`;

const SCREEN = `import 'package:flutter/material.dart';

import '../widgets/app_button.dart';
import '../widgets/status_badge.dart';

class TripsScreen extends StatelessWidget {
  const TripsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(children: [
      const StatusBadge('Booked', tone: Tone.warning),
      AppButton(label: 'Book a trip', variant: ButtonVariant.secondary, onPressed: () {}),
      // AppButton(label: 'in a comment'),
      ElevatedButton(onPressed: () {}, child: const Text('Raw "AppButton(" in a string')),
      const SearchField(hint: 'Find a trip'),
    ]);
  }
}
`;

const NAVIGATOR_APP = `import 'package:flutter/material.dart';

void main(List<String> args) => runApp(MaterialApp(
      initialRoute: '/',
      routes: <String, WidgetBuilder>{
        '/': (context) => const Placeholder(),
        '/orders': (context) => const Placeholder(),
        'not-a-route': (context) => const Placeholder(),
      },
      onGenerateRoute: (RouteSettings settings) {
        switch (settings.name) {
          case '/orders/detail':
            return null;
        }
        return null;
      },
    ));
`;

const shop = (more = {}) =>
  project({
    "pubspec.yaml": PUBSPEC,
    "lib/main.dart": MAIN,
    "lib/widgets/app_button.dart": BUTTON,
    "lib/widgets/status_badge.dart": BADGE,
    "lib/screens/trips_screen.dart": SCREEN,
    "lib/models/trip.g.dart": "class Generated extends StatelessWidget {}\n",
    "test/widget_test.dart": "void main() { AppButton(label: 'test'); }\n",
    ...more,
  });

/* ------------------------------------------------------------------ the adapter, as the registry loads it */

test("a Flutter app loads this adapter: the phone's tools, every exploration and Design System feature, Dart options", async () => {
  const root = shop();
  const adapter = await adapterFor(root, { settings: null });
  assert.equal(adapter.id, "flutter");
  assert.equal(adapter.file, path.join(TOOL, "platforms", "flutter.mjs"));
  assert.deepEqual(adapter.capabilities, {
    capture: "device",
    explorer: "device",
    slot: true,
    page: true,
    specimen: true,
    system: true,
    openProof: "device",
    network: "runtime",
    abortsWrites: false,
  });
  const plan = runPlan(adapter, {});
  assert.equal(plan.kind, "device");
  assert.equal(plan.explorer, "explore-device.mjs");
  assert.equal(plan.capture, "capture-device.mjs");
  assert.equal(plan.system, true);
  assert.equal(plan.openLater, false, "the flutter driver reads the app's tree: Open is proved on the device");
  assert.equal(typeof plan.prepare, "function");
  for (const hook of ["lintOption", "routeFiles", "sourceIndex", "installPlan", "prepare", "openDriver"]) assert.equal(typeof adapter[hook], "function", hook);
});

test("option files are <n>_<name>.dart, their ids stay <n>-<name>, and the shared page is inside.dart", async () => {
  const root = shop();
  const { option } = await adapterFor(root, { settings: null });
  assert.equal(option.ext, ".dart");
  assert.equal(option.file(2, "by-channel"), "2_by_channel.dart");
  assert.equal(option.idOf("/x/design-canvas/project/explore/shop/alerts/2_by_channel.dart"), "2-by-channel");
  for (const name of ["1_grouped.dart", "12_a_b_c.dart"]) assert.ok(option.pattern.test(name), name);
  for (const name of ["1-grouped.dart", "grouped.dart", "inside.dart", "1_grouped.tsx", "1_Grouped.dart"]) assert.ok(!option.pattern.test(name), name);
  const canvasDir = path.join(root, "design-canvas");
  const folder = path.join(canvasDir, "project", "explore", "shop", "alerts");
  for (const name of ["2_by_channel.dart", "1_grouped.dart", "inside.dart"]) write(folder, name, "// x\n");
  assert.deepEqual(optionFiles(canvasDir, "shop", "alerts", option).map((file) => path.basename(file)), ["1_grouped.dart", "2_by_channel.dart"]);
  assert.deepEqual(questionOfFile(canvasDir, path.join(folder, "inside.dart"), option), { slug: "shop", question: "alerts", shared: true });
});

test("the registry imports every option file by a relative path and lists it under <canvas>/<question>/<option>", async () => {
  const root = shop();
  const { option } = await adapterFor(root, { settings: null });
  const canvasDir = path.join(root, "design-canvas");
  write(canvasDir, "project/explore/shop/map.json", JSON.stringify({ questions: [{ id: "alerts" }, { id: "header" }] }));
  write(canvasDir, "project/explore/shop/alerts/1_grouped.dart", "// one\n");
  write(canvasDir, "project/explore/shop/alerts/2_by_channel.dart", "// two\n");
  write(canvasDir, "project/explore/shop/header/1_tall.dart", "// three\n");
  assert.equal(writeOptionRegistry(canvasDir, { option }), true);
  const text = read(canvasDir, "generated/explore.dart");
  assert.match(text, /^import '\.\.\/flutter\/design_canvas\.dart';$/m);
  assert.match(text, /^import '\.\.\/project\/explore\/shop\/alerts\/1_grouped\.dart' as o1;$/m);
  assert.match(text, /^import '\.\.\/project\/explore\/shop\/header\/1_tall\.dart' as o3;$/m);
  assert.match(text, /^final Map<String, CanvasOption> canvasOptions = <String, CanvasOption>\{$/m, "the name and type canvas_main.dart reads");
  assert.match(text, /^ {2}'shop\/alerts\/2-by-channel': CanvasOption\(info: o2\.option, states: o2\.states\),$/m);
  assert.equal(writeOptionRegistry(canvasDir, { option }), false, "written only when it changes");
  /* With no option left, the registry is the empty map the starter holds. */
  rmSync(path.join(canvasDir, "project", "explore", "shop"), { recursive: true });
  write(canvasDir, "project/explore/shop/map.json", JSON.stringify({ questions: [] }));
  writeOptionRegistry(canvasDir, { option });
  assert.match(read(canvasDir, "generated/explore.dart"), /canvasOptions = <String, CanvasOption>\{\};/);
});

/* ------------------------------------------------------------------ the Dart reader */

test("the Dart reader finds the app's widgets under lib/: public, not a screen, settled across files; enums give variant props", () => {
  const root = shop();
  const { components, raw, files, folders } = dartIndex(root, {});
  assert.ok(!files.some((file) => file.startsWith("test/")), "tests are never the app's");
  assert.ok(!files.includes("lib/models/trip.g.dart"), "generated files are never the app's");
  assert.ok(folders.includes("lib/widgets"));
  assert.deepEqual(Object.keys(components).sort(), ["lib/widgets/app_button.dart", "lib/widgets/status_badge.dart"], "no screen, no app, no private widget");
  const button = components["lib/widgets/app_button.dart"];
  assert.deepEqual(button.exports, ["AppButton", "IconAppButton"], "a widget built on a project widget is a part too");
  assert.equal(button.language, "dart");
  assert.deepEqual(button.props, { variant: ["primary", "secondary"], size: ["small", "large"] }, "an enhanced enum's cases, not its fields");
  assert.deepEqual(button.importedBy, ["lib/screens/trips_screen.dart"], "the call in a comment and in a string are not uses");
  assert.equal(button.doc, "The one button of the shop.", "the first part's own doc, above its annotation");
  assert.equal(button.dart.parts.IconAppButton.doc, "A button with an icon before its words.");
  assert.deepEqual(button.draws, ["ElevatedButton"]);
  assert.equal(button.example.file, "lib/screens/trips_screen.dart");
  assert.equal(button.example.name, "AppButton");
  assert.equal(button.example.line, 13);
  const own = button.dart.parts.AppButton;
  assert.deepEqual(own.params.map((one) => one.name), ["label", "variant", "size", "loading", "onPressed"]);
  assert.deepEqual(own.params.find((one) => one.name === "variant"), { name: "variant", type: "ButtonVariant", named: true, required: false, default: "ButtonVariant.primary" });
  assert.deepEqual(own.switches, ["loading"]);
  assert.equal(own.uses, 1);
  assert.deepEqual(own.sites[0].args, { label: "'Book a trip'", variant: "ButtonVariant.secondary", onPressed: "() {}" });
  const badge = components["lib/widgets/status_badge.dart"];
  assert.deepEqual(badge.exports, ["SearchField", "StatusBadge"]);
  assert.deepEqual(badge.props, { tone: ["info", "warning", "danger"] });
  assert.deepEqual(badge.dart.parts.StatusBadge.params.map((one) => [one.name, one.named]), [["text", false], ["tone", true]]);
  assert.deepEqual(badge.dart.parts.SearchField.bodyRaw, { TextField: 1 }, "its State's build is the part's body");
  assert.deepEqual(raw["lib/screens/trips_screen.dart"], { ElevatedButton: 1 });
  assert.deepEqual(raw["lib/widgets/app_button.dart"], { ElevatedButton: 1 });
});

test("the component index takes the Dart parts through the adapter's sourceIndex", async () => {
  const root = shop();
  const adapter = await adapterFor(root, { settings: null });
  const index = buildIndex({ root, adapter });
  assert.deepEqual(index.components["lib/widgets/app_button.dart"].exports, ["AppButton", "IconAppButton"]);
  assert.equal(index.components["lib/widgets/app_button.dart"].importers, 1);
  assert.equal(index.raw["lib/screens/trips_screen.dart"].ElevatedButton, 1);
  assert.equal(index.rawJobs.ElevatedButton, "button");
});

test("readDart reads one file alone: classes with their bases and bodies, enums, imports", () => {
  const read = readDart(BUTTON);
  assert.deepEqual(read.enums, { ButtonVariant: ["primary", "secondary"], Size: ["small", "large"] });
  assert.deepEqual(read.classes.map((one) => [one.name, one.base]), [["AppButton", "StatelessWidget"], ["IconAppButton", "AppButton"], ["_Ink", "StatelessWidget"]]);
  assert.deepEqual(read.imports.map((one) => one.spec), ["package:flutter/material.dart"]);
});

test("routes come from go_router (nested paths joined, shells left out) and from a Navigator's routes and named cases", () => {
  const root = shop({ "lib/legacy.dart": NAVIGATOR_APP });
  assert.deepEqual(dartRoutes(root), [
    { route: "/", file: "lib/legacy.dart", dynamic: false },
    { route: "/orders", file: "lib/legacy.dart", dynamic: false },
    { route: "/orders/detail", file: "lib/legacy.dart", dynamic: false },
    { route: "/settings", file: "lib/main.dart", dynamic: false },
    { route: "/trips/:id", file: "lib/main.dart", dynamic: true },
  ]);
});

/* ------------------------------------------------------------------ the option check */

const GOOD = `// ignore_for_file: file_names

import 'package:flutter/material.dart';
import 'package:shop/widgets/app_button.dart';
import 'package:intl/intl.dart';

import '../../../../flutter/design_canvas.dart';

const OptionInfo option = OptionInfo(label: 'Grouped', note: 'Alerts by topic, newest first');

final Map<String, CanvasOptionState> states = <String, CanvasOptionState>{
  'default': (Map<String, Object?> props) => Column(children: [
        const Text('Your alerts'),
        AppButton(label: 'Book a trip', onPressed: () {}),
        AppButton(label: 'Mute every alert', variant: ButtonVariant.secondary),
      ]),
  'empty': (Map<String, Object?> props) => const Text('Nothing new: {"a": 1}'),
};
`;

async function checkerFor(root) {
  const canvasDir = path.join(root, "design-canvas");
  /* The installed in-app file, which every option imports. */
  write(root, "design-canvas/flutter/design_canvas.dart", readFileSync(path.join(STUBS, "design_canvas.dart"), "utf8"));
  const adapter = await adapterFor(root, { settings: null });
  const checker = optionChecker({ root, canvasDir, slug: "shop", adapter });
  assert.equal(checker.problem, undefined);
  const question = { id: "alerts", today: { route: "/" }, states: [{ id: "default" }, { id: "empty" }] };
  const check = (rel, text, more = {}) => {
    write(root, rel, text);
    return checker.check({ file: path.join(root, rel), text, question: more.question ?? question, shared: more.shared ?? false, inScreen: more.inScreen ?? false });
  };
  return check;
}
const OPTION = "design-canvas/project/explore/shop/alerts/1_grouped.dart";

test("a Dart option made of the app's parts passes, with its states, its words and its new copy", async () => {
  const root = shop();
  const check = await checkerFor(root);
  const result = check(OPTION, GOOD);
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.states, ["default", "empty"]);
  assert.deepEqual(result.fields, { label: "Grouped", note: "Alerts by topic, newest first" });
  assert.equal(result.page, false);
  assert.deepEqual(result.newCopy, ["Your alerts", "Mute every alert", 'Nothing new: {"a": 1}'], "Book a trip is the app's own words");
});

test("a Dart option is refused for what would break its round: exports, states, imports, raw controls", async () => {
  const root = shop();
  const check = await checkerFor(root);
  const problems = (text, more) => check(OPTION, text, more).problems.map((line) => line.replace(`${OPTION}:`, ""));

  assert.deepEqual(problems("import 'package:flutter/widgets.dart';\n"), ["1: exports no `option` (const OptionInfo option = OptionInfo(label: ..., note: ...))", "1: exports no `states` map, one draw per state the question map names"]);
  assert.deepEqual(problems(GOOD.replace("'Grouped'", "'Grouped $count'")), ["9: `option` has no \"label\" written as plain text"]);
  assert.deepEqual(problems(GOOD.replace("'empty'", "'loading'")), ['11: draws "loading", which the question map does not name: add it to the map or take it out']);
  assert.deepEqual(problems(GOOD.replace("  'default'", "  'first'")), ['11: draws no "default", the main state every option is drawn in first', '11: draws "first", which the question map does not name: add it to the map or take it out']);

  const raw = GOOD.replace("const Text('Your alerts'),", "ElevatedButton(onPressed: null, child: const Text('Your alerts')),");
  assert.deepEqual(problems(raw), [
    '13: a raw ElevatedButton: the product draws this job with its own part, so use that part (components.mjs find "button"), or say why this one is one of a kind (// design-canvas:bespoke <why>)',
  ]);
  assert.deepEqual(problems(GOOD.replace("const Text('Your alerts'),", "// design-canvas:bespoke a one-off map pin\n        ElevatedButton(onPressed: null, child: const Text('Your alerts')),")), []);

  const imports = GOOD.replace(
    "import 'package:intl/intl.dart';",
    [
      "import 'package:intl/intl.dart';",
      "import 'package:shop/widgets/gone.dart';",
      "import 'package:collection/collection.dart';",
      "import '../../../../../lib/widgets/status_badge.dart';",
      "import '../../../../generated/explore.dart';",
      "import '../header/1_tall.dart';",
      "import 'file:///Users/someone/shop/lib/main.dart';",
    ].join("\n"),
  );
  write(root, "design-canvas/project/explore/shop/header/1_tall.dart", "// another option\n");
  write(root, "design-canvas/generated/explore.dart", "// the registry\n");
  assert.deepEqual(problems(imports), [
    "6: imports \"package:shop/widgets/gone.dart\", which does not resolve to a file (lib/widgets/gone.dart), so the build would break",
    '7: imports the package "collection", which is not among the dependencies in pubspec.yaml, so the build would break',
    '8: imports "../../../../../lib/widgets/status_badge.dart", a file of lib/, by its path: Dart would load a second copy of it beside the app\'s own, so import it as package:shop/widgets/status_badge.dart',
    "9: imports \"../../../../generated/explore.dart\" from the canvas's own files outside explore/: an option imports only the product's files, its exploration's files and design-canvas/flutter/design_canvas.dart",
    '11: imports "file:///Users/someone/shop/lib/main.dart" by its file: address: an option imports by package: or a relative path',
  ]);
  assert.deepEqual(problems(GOOD.replace("import '../../../../flutter/design_canvas.dart';", "")), ["1: uses OptionInfo, and imports no design-canvas/flutter/design_canvas.dart, where it is"]);
});

test("an option built inside the real screen draws no page; a whole-page option names its page", async () => {
  const root = shop();
  const check = await checkerFor(root);
  const inScreen = check(OPTION, GOOD.replace("note: 'Alerts by topic, newest first'", "note: 'Alerts by topic', page: true"), { inScreen: true });
  assert.deepEqual(inScreen.problems.map((line) => line.replace(`${OPTION}:`, "")), [
    "9: this question's options are built inside the real screen (the map's slot), never on a page of their own: take `page` out; a page of its own only when the reviewer asks for one (\"standalone\": true in the map)",
  ]);
  const shared = check("design-canvas/project/explore/shop/alerts/inside.dart", "import 'package:flutter/widgets.dart';\n", { shared: true, inScreen: true });
  assert.deepEqual(shared.problems.map((line) => line.replace(/^[^:]+:/, "")), [
    "1: draws a page around the options, but this question's options are built inside the real screen (the map's slot), which is already around them: delete this file",
  ]);
  const page = check(OPTION, `${GOOD}\nconst String page = '/trips';\n`);
  assert.deepEqual(page.problems, []);
  assert.equal(page.page, "/trips");
  assert.equal(check(OPTION, GOOD.replace("note: 'Alerts by topic, newest first'", "note: 'Alerts', page: true")).page, true);
  assert.deepEqual(check(OPTION, `${GOOD}\nconst String page = 'trips?x=1';\n`).problems.map((line) => line.replace(`${OPTION}:`, "")), ['20: `page` is "trips?x=1": an app address like "/tasks", with no query']);
});

test("a question that asks for notes needs pros and cons beside the label and note", async () => {
  const root = shop();
  const check = await checkerFor(root);
  const question = { id: "alerts", today: null, notes: true, states: [{ id: "default" }] };
  const text = GOOD.replace(/ {2}'empty'.*\n/, "");
  assert.deepEqual(check(OPTION, text, { question }).problems.map((line) => line.replace(`${OPTION}:`, "")), ['9: `option` has no "pros" written as plain text', '9: `option` has no "cons" written as plain text']);
  const noted = text.replace("note: 'Alerts by topic, newest first'", "note: 'By topic', pros: 'Calm', cons: 'Slower to scan'");
  const result = check(OPTION, noted, { question });
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.fields, { label: "Grouped", note: "By topic", pros: "Calm", cons: "Slower to scan" });
});

/* ------------------------------------------------------------------ the slot's import */

test("the slot's import line names design_canvas.dart by its absolute file: address, the same library canvas_main.dart imports", () => {
  const root = shop();
  const line = slotImportLine(root);
  const href = pathToFileURL(path.join(root, "design-canvas", "flutter", "design_canvas.dart")).href;
  assert.equal(line, `import '${href}'; // design-canvas:local`);
  assert.ok(href.startsWith("file:///"));
  /* canvas_main.dart, run by its path, reaches design_canvas.dart relatively: Dart resolves it to the very same address, so the
     slot and the entrypoint share one library (one DesignCanvas.current), never two copies of it. */
  const main = pathToFileURL(path.join(root, "design-canvas", "flutter", "canvas_main.dart")).href;
  assert.match(readFileSync(path.join(STUBS, "canvas_main.dart"), "utf8"), /^import 'design_canvas\.dart';$/m);
  assert.equal(new URL("design_canvas.dart", main).href, href);
  /* A project reached through a link is named by its real path, as flutter run names the entrypoint it compiles. */
  assert.equal(slotImportLine(path.join(root, "lib", "..")), line);
  const { slot } = flutterAdapter;
  assert.deepEqual(slot.imports(root), [line]);
  assert.equal(slot.open("shop/header"), "CanvasSlot(name: 'shop/header', props: <String, Object?>{ <the values the options need> }, child: // design-canvas:local");
  assert.equal(slot.close, "), // design-canvas:local");
});

/* ------------------------------------------------------------------ the install plan */

async function planOf(root, { needs = {}, settings = null, fresh = settings === null } = {}) {
  const adapter = await adapterFor(root, { settings: null });
  const ctx = { root, skill: SKILL, canvasDir: path.join(root, "design-canvas"), platform: "flutter", stack: null, expoRouter: false, appDir: ".", why: adapter.why, needs: { pin: false, specimen: false, explore: false, ...needs }, declarations: null, settings, fresh };
  const raw = await adapter.installPlan(ctx);
  const checked = checkPlan(raw, { target: root, skill: SKILL });
  assert.deepEqual(checked.problems, []);
  return { raw, plan: checked.plan };
}

test("the install puts the canvas's entrypoint and in-app file beside the app, with no line in lib/, and the iPhone simulator as its phone", async () => {
  const root = shop();
  const { raw, plan } = await planOf(root);
  const byPath = Object.fromEntries(plan.files.map((one) => [one.path, one]));
  assert.deepEqual(Object.keys(byPath).sort(), [
    "design-canvas/README.md",
    "design-canvas/flutter/canvas_main.dart",
    "design-canvas/flutter/design_canvas.dart",
    "design-canvas/generated/explore.dart",
    "design-canvas/project/states.dart",
  ]);
  assert.equal(byPath["design-canvas/flutter/design_canvas.dart"].from, path.join(STUBS, "design_canvas.dart"));
  assert.equal(byPath["design-canvas/flutter/design_canvas.dart"].overwrite, true, "the canvas's own file, kept current");
  assert.equal(byPath["design-canvas/generated/explore.dart"].from, path.join(STUBS, "explore.starter.dart"));
  assert.equal(byPath["design-canvas/generated/explore.dart"].overwrite, false, "each round writes it");
  assert.equal(byPath["design-canvas/project/states.dart"].overwrite, false, "the team's pins, once written");
  assert.equal(byPath["design-canvas/README.md"].overwrite, false);
  const main = byPath["design-canvas/flutter/canvas_main.dart"].text;
  assert.match(main, /^import 'package:shop\/main\.dart' as app;$/m);
  assert.match(main, /^ {2}app\.main\(\);$/m);
  assert.doesNotMatch(main.replace(/^\/\/.*$/gm, ""), /__APP_PACKAGE__/);
  assert.deepEqual(plan.localLines, [], "nothing in lib/ changes");
  assert.ok(plan.files.every((one) => one.path.startsWith("design-canvas/")));
  assert.deepEqual(plan.kit, ["types.ts", "system.ts"]);
  /* A new canvas photographs on the iPhone simulator through the flutter driver. */
  assert.deepEqual(plan.settings, { simulator: { driver: "flutter" } });
  assert.equal(deviceKindOf(plan.settings, "flutter"), "ios");
  assert.equal(driverNameOf({ platform: "flutter", settings: plan.settings }), "flutter");
  /* The run command, in the README and, while the app has never run for the canvas, in the to-do. */
  const command = flutterRunCommand({ root, settings: plan.settings });
  assert.equal(command, "flutter run -d <device id from `flutter devices`> -t design-canvas/flutter/canvas_main.dart --pid-file design-canvas/rounds/flutter.pid --vmservice-out-file design-canvas/rounds/vm-service.txt");
  assert.ok(byPath["design-canvas/README.md"].text.includes(command));
  assert.ok(plan.todo.some((line) => line.includes(command)), plan.todo.join("\n"));
  assert.equal(raw.settings.simulator.driver, "flutter");
});

test("an existing canvas keeps its settings; a running app has no run to-do; a declared state with no pin is a to-do", async () => {
  const root = shop({ "design-canvas/rounds/vm-service.txt": "http://127.0.0.1:50300/abc=/\n" });
  const settings = { simulator: { driver: "flutter", device: "6A1B" } };
  const { plan } = await planOf(root, { settings, needs: { pin: true } });
  assert.deepEqual(plan.settings, {});
  assert.ok(!plan.todo.some((line) => line.includes("flutter run")), plan.todo.join("\n"));
  assert.ok(plan.todo.some((line) => /a screen declares a state.*design-canvas\/project\/states\.dart/.test(line)), plan.todo.join("\n"));
  const readme = plan.files.find((one) => one.path === "design-canvas/README.md").text;
  assert.ok(readme.includes("flutter run -d 6A1B -t design-canvas/flutter/canvas_main.dart"), readme);
  /* Pins written: no to-do. */
  write(root, "design-canvas/project/states.dart", "final Map<String, CanvasStatePin> canvasStates = <String, CanvasStatePin>{\n  'empty': () {},\n};\n");
  assert.ok(!(await planOf(root, { settings, needs: { pin: true } })).plan.todo.some((line) => line.includes("a screen declares a state")));
});

test("the entrypoint calls the app's own main wherever it is and however it is declared", async () => {
  const root = shop({ "lib/main.dart": "// moved\n", "lib/src/app.dart": NAVIGATOR_APP });
  const main = (await planOf(root)).plan.files.find((one) => one.path === "design-canvas/flutter/canvas_main.dart").text;
  assert.match(main, /^import 'package:shop\/src\/app\.dart' as app;$/m);
  assert.match(main, /^ {2}app\.main\(const <String>\[\]\);$/m, "a main that takes its arguments is handed none");
});

/* ------------------------------------------------------------------ the driver it opens */

/** A running app that only records what it is asked: a fresh open, a hot reload, a hot restart. */
function scriptedApp({ restart = { ok: true }, reload = { ok: true }, running = true, session = `${Date.now() * 1000}-7` } = {}) {
  const calls = [];
  let now = session;
  const driver = {
    name: "flutter",
    prepare: async () => {
      calls.push("prepare");
      if (!running) throw new Error("the Flutter app is not running for the canvas (no design-canvas/rounds/vm-service.txt): start it with\n  flutter run -d x -t design-canvas/flutter/canvas_main.dart");
      return { rebuilt: false };
    },
    open: async (args) => {
      calls.push(["open", args]);
      return { ok: true };
    },
    tree: async () => ({ route: "/", surfaces: [], nodes: [] }),
    act: async () => ({ ok: true }),
    idle: async () => ({ ok: true }),
    where: async () => ({ route: "/", idle: true, reassembled: 0, session: now }),
    reload: async () => {
      calls.push("reload");
      return reload;
    },
    restart: async () => {
      calls.push("restart");
      if (restart.ok) now = `${Date.now() * 1000}-8`;
      return restart;
    },
    close: async () => calls.push("close"),
  };
  return { driver, calls };
}

test("a frame after a relaunchAfter frame starts the app again (a hot restart); a fresh frame only rebuilds the app's root", async () => {
  const { driver, calls } = scriptedApp();
  const wrapped = checkDriver(relaunching(driver), "flutter");
  assert.deepEqual(await wrapped.open({ address: "/trips?canvas=empty", fresh: true }), { ok: true });
  assert.deepEqual(calls, [["open", { address: "/trips?canvas=empty", fresh: true }]], "fresh: no restart, the extension rebuilds the root");
  calls.length = 0;
  assert.deepEqual(await wrapped.open({ address: "/settings", relaunch: true }), { ok: true });
  assert.deepEqual(calls, ["restart", ["open", { address: "/settings", fresh: true }]]);
  const failing = relaunching(scriptedApp({ restart: { ok: false, why: "no design-canvas/rounds/flutter.pid" } }).driver);
  assert.deepEqual(await failing.open({ address: "/settings", relaunch: true }), { ok: false, why: "the app could not start again before this frame: no design-canvas/rounds/flutter.pid" });
  /* A driver with no restart (another driver named in the settings) is handed back as it is. */
  const plain = { ...driver, restart: undefined };
  assert.equal(relaunching(plain), plain);
});

test("the adapter opens the flutter driver, wrapped so a relaunch reaches it", async () => {
  const root = shop();
  const adapter = await adapterFor(root, { settings: null });
  const driver = await adapter.openDriver({ platform: "flutter", root, settings: { simulator: { driver: "flutter" } }, device: { platform: "ios" } });
  assert.equal(driver.name, "flutter");
  assert.equal(typeof driver.restart, "function");
  const opened = await driver.open({ address: "/", relaunch: true });
  assert.equal(opened.ok, false);
  assert.match(opened.why, /^the app could not start again before this frame: no design-canvas\/rounds\/flutter\.pid/);
  await driver.close();
});

/* ------------------------------------------------------------------ prepare: hot reload or hot restart by signal */

const past = (root, rel, ms) => utimesSync(path.join(root, rel), new Date(ms), new Date(ms));

test("prepare reloads a change in lib/, restarts for a change in the canvas's Dart files, and sends nothing when the app is current", async () => {
  const root = shop({
    "design-canvas/flutter/design_canvas.dart": "// x\n",
    "design-canvas/generated/explore.dart": "// x\n",
    "design-canvas/project/states.dart": "// x\n",
    "design-canvas/project/explore/shop/alerts/1_grouped.dart": "// x\n",
  });
  const canvasDir = path.join(root, "design-canvas");
  const longAgo = Date.now() - 3_600_000;
  for (const rel of ["lib/main.dart", "lib/widgets/app_button.dart", "lib/widgets/status_badge.dart", "lib/screens/trips_screen.dart", "lib/models/trip.g.dart", "design-canvas/flutter/design_canvas.dart", "design-canvas/generated/explore.dart", "design-canvas/project/states.dart", "design-canvas/project/explore/shop/alerts/1_grouped.dart"])
    past(root, rel, longAgo);
  const session = `${(Date.now() - 60_000) * 1000}-1`;

  /* The app started a minute ago, after every file: nothing to send. */
  let app = scriptedApp({ session });
  let done = await prepare({ root, canvasDir, settings: {}, driver: app.driver });
  assert.deepEqual(app.calls, ["prepare"]);
  assert.deepEqual(done, { rebuilt: false, why: "the running app already has every Dart change" });
  const record = JSON.parse(readFileSync(path.join(canvasDir, "rounds", RELOAD_RECORD), "utf8"));
  assert.equal(record.session, session);

  /* A screen edited since: a hot reload. */
  write(root, "lib/screens/trips_screen.dart", `${SCREEN}\n`);
  app = scriptedApp({ session });
  done = await prepare({ root, canvasDir, settings: {}, driver: app.driver });
  assert.deepEqual(app.calls, ["prepare", "reload"]);
  assert.deepEqual(done, { rebuilt: true, why: "hot reloaded 1 changed Dart file into the running app (lib/screens/trips_screen.dart)" });
  app = scriptedApp({ session });
  assert.deepEqual((await prepare({ root, canvasDir, settings: {}, driver: app.driver })).rebuilt, false, "reloaded once, not again");

  /* A round's options and registry: read once when the app starts, so a hot restart. */
  write(root, "design-canvas/project/explore/shop/alerts/2_by_channel.dart", "// y\n");
  write(root, "design-canvas/generated/explore.dart", "// z\n");
  write(root, "lib/main.dart", `${MAIN}\n`);
  app = scriptedApp({ session });
  done = await prepare({ root, canvasDir, settings: {}, driver: app.driver });
  assert.deepEqual(app.calls, ["prepare", "restart"]);
  assert.deepEqual(done, {
    rebuilt: true,
    why: "hot restarted the app for 3 changed Dart files (design-canvas/generated/explore.dart, design-canvas/project/explore/shop/alerts/2_by_channel.dart, lib/main.dart): the canvas's options and states are read when it starts",
  });
  const after = JSON.parse(readFileSync(path.join(canvasDir, "rounds", RELOAD_RECORD), "utf8"));
  assert.notEqual(after.session, session, "the record follows the restarted app");
});

test("prepare fails in one line, with the run command, when the app is not running or cannot reload", async () => {
  const root = shop();
  const canvasDir = path.join(root, "design-canvas");
  const stopped = await prepare({ root, canvasDir, settings: {}, driver: scriptedApp({ running: false }).driver });
  assert.equal(stopped.rebuilt, false);
  assert.equal(stopped.error, "the Flutter app is not running for the canvas (no design-canvas/rounds/vm-service.txt): start it with flutter run -d x -t design-canvas/flutter/canvas_main.dart");
  assert.ok(!stopped.error.includes("\n"));
  const failing = await prepare({ root, canvasDir, settings: {}, driver: scriptedApp({ session: "0-1", reload: { ok: false, why: "the app did not reload within 30 s:\n  see the terminal" } }).driver });
  assert.deepEqual(failing, { rebuilt: false, error: "the app did not reload within 30 s: see the terminal" });
});

/* ------------------------------------------------------------------ the Large text column */

test("the Large text column is drawn at the iPhone lane's size: SwiftUI's accessibility2, body text 33 points over 17", () => {
  assert.equal(LARGE_TEXT_SCALE, 33 / 17);
});

test("the in-app part draws its Large text column at that size", { todo: "stubs/flutter/design_canvas.dart still holds _largeText = 1.35 (the in-app file's owner changes it)" }, () => {
  const text = readFileSync(path.join(STUBS, "design_canvas.dart"), "utf8");
  const given = /const double _largeText = ([^;]+);/.exec(text)?.[1];
  assert.equal(Function(`return (${given});`)(), LARGE_TEXT_SCALE);
});

/* ------------------------------------------------------------------ the Dart address parser and the reference */

/** Addresses the canvas writes, and edge cases of the parser, each with what the reference reads. */
const ADDRESSES = [
  ["/trips", { kind: "screen", route: "/trips", path: "/trips", query: {}, hash: "", state: null, explore: null, system: null }],
  ["/trips?canvas=empty", { kind: "screen", route: "/trips", state: "empty" }],
  ["/trips/7?tab=past&canvas=empty#top", { kind: "screen", route: "/trips/7?tab=past#top", path: "/trips/7", query: { tab: "past" }, hash: "#top", state: "empty" }],
  ["/trips?state=open&canvas=x", { route: "/trips?state=open", query: { state: "open" }, state: "x" }],
  ["/trips?explore=shop/header/1-tall&state=busy&canvas=empty", { kind: "screen", route: "/trips", state: "empty", explore: { slug: "shop", question: "header", option: "1-tall", state: "busy" } }],
  ["/design-canvas/explore/shop/alerts/2-by-channel?state=empty", { kind: "option", route: "/", path: "/", explore: { slug: "shop", question: "alerts", option: "2-by-channel", state: "empty" } }],
  ["/app/design-canvas/explore/shop/alerts/1-grouped/", { kind: "option", route: "/app", path: "/app", explore: { slug: "shop", question: "alerts", option: "1-grouped", state: null } }],
  ["/design-canvas/system/buttons,badges?cell=variants%2Fprimary%2Fdefault", { kind: "system", route: "/", system: { sets: ["buttons", "badges"], cell: "variants/primary/default" } }],
  ["/search?q=two+words&x=%41%42&bad=%E0%A4%A&design-canvas-open=shop~f1", { route: "/search?q=two+words&x=%41%42&bad=%E0%A4%A", query: { q: "two words", x: "AB", bad: "%E0%A4%A" } }],
  ["  /trips?flag  ", { route: "/trips?flag", query: { flag: "" } }],
  ["http://127.0.0.1:3000/trips?canvas=empty#x", { route: "/trips#x", path: "/trips", state: "empty", hash: "#x" }],
  ["http://127.0.0.1:3000", { route: "/", path: "/" }],
];
const REFUSED = [
  ["trips", 'address "trips": an address is a route starting with /, as the declaration writes it'],
  ["/trips?explore=shop/header", "address /trips?explore=shop/header: explore=shop/header is not <canvas>/<question>/<option>"],
  ["/design-canvas/system/", "address /design-canvas/system/: /design-canvas/system/ names no set"],
];

test("the reference parser reads every address of the parity table as the table says", () => {
  for (const [address, wanted] of ADDRESSES) {
    const got = parseCanvasAddress(address);
    for (const [key, value] of Object.entries(wanted)) assert.deepEqual(got[key], value, `${address}: ${key}`);
  }
  for (const [address, why] of REFUSED) assert.throws(() => parseCanvasAddress(address), { message: why });
});

/** One `const NAME = /.../;` of a module's text, as its source. */
const regexIn = (text, name) => new RegExp(`const ${name} = /(.+)/;`).exec(text)?.[1];
/** One Dart raw string regex, `RegExp(r'...')` after `name =`. */
const dartRegexIn = (text, name) => new RegExp(`${name} = RegExp\\(r'(.+?)'\\);`).exec(text)?.[1];
/** A JavaScript regex source as Dart writes it in a raw string: a slash needs no escape there. */
const asDart = (source) => source.replace(/\\\//g, "/");

test("the Dart address parser has the reference's shape: the same patterns, canvas keys, decoding and refusals", () => {
  const dart = readFileSync(path.join(STUBS, "design_canvas.dart"), "utf8");
  const reference = readFileSync(path.join(TOOL, "drivers", "contract.mjs"), "utf8");
  assert.equal(dartRegexIn(dart, "_optionPage"), asDart(regexIn(reference, "OPTION_PAGE")));
  assert.equal(dartRegexIn(dart, "_systemPage"), asDart(regexIn(reference, "SYSTEM_PAGE")));
  /* The canvas's own parameters: the pinned state, a slotted option, the Open button's frame; `state` beside an option, `cell` on the specimen. */
  assert.match(reference, /const STATE_PARAM = "canvas";/);
  assert.match(reference, /const EXPLORE_PARAM = "explore";/);
  assert.match(reference, /const OPEN_PARAM = "design-canvas-open";/);
  assert.match(dart, /<String>\{'canvas', 'explore', 'design-canvas-open', if \(!ownState\) 'state', if \(systemPage != null\) 'cell'\}/);
  assert.match(reference, /new Set\(\[STATE_PARAM, EXPLORE_PARAM, OPEN_PARAM, \.\.\.\(ownState \? \[\] : \["state"\]\), \.\.\.\(systemPage \? \["cell"\] : \[\]\)\]\)/);
  /* Decoding: `+` is a space and a broken escape is kept as written, in both. */
  assert.match(reference, /decodeURIComponent\(text\.replace\(\/\\\+\/g, " "\)\)/);
  assert.match(dart, /Uri\.decodeQueryComponent\(text\)/);
  /* The refusals, word for word. */
  assert.ok(dart.includes("an address is a route starting with /, as the declaration writes it"));
  assert.ok(dart.includes("is not <canvas>/<question>/<option>"));
  assert.ok(dart.includes("/design-canvas/system/ names no set"));
});

test(
  "the Dart address parser reads every address of the parity table as the reference does (flutter test)",
  { skip: process.env.CANVAS_FLUTTER_E2E === "1" && process.env.CANVAS_FLUTTER_APP ? false : "waits for the Flutter install: CANVAS_FLUTTER_E2E=1 CANVAS_FLUTTER_APP=<a lab Flutter app>" },
  () => {
    const app = path.resolve(process.env.CANVAS_FLUTTER_APP);
    const cases = ADDRESSES.map(([address]) => ({ address, want: parseCanvasAddress(address) }));
    const refused = REFUSED.map(([address, why]) => ({ address, why }));
    const dartString = (value) => `'${String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\$/g, "\\$")}'`;
    const file = path.join(app, "test", "design_canvas_address_parity_test.dart");
    const source = `// Written by tool/tests/flutter-adapter.test.mjs: the in-app parser against the reference's answers.
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';

import '${pathToFileURL(path.join(STUBS, "design_canvas.dart")).href}';

Map<String, Object?> asJson(CanvasAddress a) => <String, Object?>{
      'kind': a.kind,
      'route': a.route,
      'path': a.path,
      'query': a.query,
      'hash': a.hash,
      'state': a.state,
      'explore': a.explore == null ? null : <String, Object?>{'slug': a.explore!.slug, 'question': a.explore!.question, 'option': a.explore!.option, 'state': a.explore!.state},
      'system': a.system == null ? null : <String, Object?>{'sets': a.system!.sets, 'cell': a.system!.cell},
    };

void main() {
  final cases = jsonDecode(${dartString(JSON.stringify(cases))}) as List<Object?>;
  final refused = jsonDecode(${dartString(JSON.stringify(refused))}) as List<Object?>;
  for (final one in cases.cast<Map<String, Object?>>()) {
    test(one['address'], () => expect(jsonEncode(asJson(CanvasAddress.parse(one['address']! as String))), jsonEncode(one['want'])));
  }
  for (final one in refused.cast<Map<String, Object?>>()) {
    test(one['address'], () => expect(() => CanvasAddress.parse(one['address']! as String), throwsA(isA<FormatException>().having((e) => e.message, 'message', one['why']))));
  }
}
`;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, source);
    try {
      const run = spawnSync("flutter", ["test", file], { cwd: app, encoding: "utf8", timeout: 600_000 });
      assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    } finally {
      rmSync(file, { force: true });
    }
  },
);

test("nothing of the Flutter adapter reaches a project of another platform", async () => {
  const next = project({ "package.json": JSON.stringify({ dependencies: { next: "16.0.0", react: "19.0.0" } }), "pubspec.yaml": PUBSPEC });
  const adapter = await adapterFor(next, { settings: null });
  assert.equal(adapter.platform, "web");
  assert.equal(adapter.file, null, "Next keeps today's code path");
  assert.ok(existsSync(path.join(TOOL, "platforms", "flutter.mjs")));
});
