/**
 * The Swift index (`tool/lang/swift.mjs`) and the iPhone Design System's parts and specimens (`tool/ios/specimens.mjs`): the
 * parts a SwiftUI or UIKit project has (views, styles, modifiers, UIKit controls), their variant enums and switches, every call
 * site with what it hands the part, the raw controls, the previews; the parts the captured screens use, chosen without a
 * record of what drew what; and the generated `CanvasSpecimens.swift` with its cells per variant and column (Default,
 * Disabled, Busy, Dark, Large text).
 *
 *   node --test tool/tests/swift-index.test.mjs
 *
 * Everything runs in throwaway project folders. Two tests run the Swift compiler (`swiftc -dump-parse`, and a type check of
 * the generated specimens against the fixture's parts); they are skipped on a machine with no Xcode. Run this file through
 * the shared heavy-job lock when other jobs share the machine.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { buildIndex } from "../components.mjs";
import { rawTableFor } from "../lang/raw-controls.mjs";
import { exactCalls, readSwift, refineSites, swiftFiles, swiftIndex } from "../lang/swift.mjs";
import { partJob, SPECIMEN_FILE, specimenSwift, swiftParts, swiftScreenParts } from "../ios/specimens.mjs";
import { setsFor } from "../system-generate.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function project(files) {
  const root = mkdtempSync(path.join(tmpdir(), "swift-index-"));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}

let swiftc = false;
try {
  execFileSync("xcrun", ["--find", "swiftc"], { stdio: "ignore" });
  swiftc = true;
} catch {
  swiftc = false;
}

/* ------------------------------------------------------------------ the fixture: a small SwiftUI shop with one UIKit part */

const SHOP = {
  "Shop.xcodeproj/project.pbxproj": "// !$*UTF8*$!\n{}\n",
  "Shop/ShopApp.swift": `import SwiftUI

@main
struct ShopApp: App {
    var body: some Scene {
        WindowGroup { RootView() }
    }
}
`,
  "Shop/RootView.swift": `import SwiftUI

struct RootView: View {
    var body: some View {
        TabView {
            OrdersScreen()
            SettingsScreen()
        }
    }
}
`,
  "Shop/Parts/PrimaryButton.swift": `import SwiftUI

/// The app's main call to action. Use it for the one primary action of a screen.
struct PrimaryButton: View {
    enum Kind {
        case primary, secondary
        case destructive
        case custom(Color)
    }

    let title: String
    var kind: Kind = .primary
    var isLoading: Bool = false
    let action: () -> Void

    init(_ title: String, kind: Kind = .primary, isLoading: Bool = false, action: @escaping () -> Void) {
        self.title = title
        self.kind = kind
        self.isLoading = isLoading
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            if isLoading { ProgressView() } else { Text(title) }
        }
        .buttonStyle(.borderedProminent)
    }
}

#Preview {
    VStack {
        PrimaryButton("Place order", kind: .primary) {}
        PrimaryButton("Cancel", kind: .secondary) {}
    }
}
`,
  "Shop/Parts/FieldRow.swift": `import SwiftUI

struct FieldRow: View {
    let label: String
    @Binding var text: String
    @FocusState private var focused: Bool

    var body: some View {
        HStack {
            Text(label)
            TextField(label, text: $text)
                .focused($focused)
        }
    }
}

#Preview("Filled") {
    @Previewable @State var email = "ana@example.com"
    FieldRow(label: "Email", text: $email)
}
`,
  "Shop/Parts/BadgeView.swift": `import SwiftUI

struct BadgeView: View {
    enum Tone: String, CaseIterable { case neutral, success, warning }

    let text: String
    var tone: Tone = .neutral

    var body: some View {
        Text(text).padding(4).background(Capsule().fill(.gray.opacity(0.2)))
    }
}

struct BadgeView_Previews: PreviewProvider {
    static var previews: some View {
        BadgeView(text: "New", tone: .success)
    }
}
`,
  "Shop/Parts/CardView.swift": `import SwiftUI

struct CardView<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading) { content() }
            .padding()
            .modifier(CardShadow())
    }
}

private struct CardShadow: ViewModifier {
    func body(content: Content) -> some View { content.shadow(radius: 2) }
}
`,
  "Shop/Parts/GhostButton.swift": `import SwiftUI

struct GhostButton: View {
    let title: String
    let action: () -> Void

    var body: some View {
        Button(title, action: action).buttonStyle(.plain)
    }
}
`,
  "Shop/Parts/PrimaryStyle.swift": `import SwiftUI

struct PrimaryStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.padding().background(Color.accentColor)
    }
}

extension ButtonStyle where Self == PrimaryStyle {
    static var primary: PrimaryStyle { PrimaryStyle() }
}

struct Elevated: ViewModifier {
    func body(content: Content) -> some View { content.shadow(radius: 4) }
}

extension View {
    func elevated() -> some View { modifier(Elevated()) }
}
`,
  "Shop/Parts/PillButton.swift": `import UIKit

final class PillButton: UIButton {
    convenience init(title: String) {
        self.init(type: .system)
        setTitle(title, for: .normal)
    }
}
`,
  "Shop/Screens/OrdersScreen.swift": `import SwiftUI

struct OrdersScreen: View {
    @State private var query = ""
    let name: String? = nil

    var body: some View {
        NavigationStack {
            FieldRow(label: "Search", text: $query)
            BadgeView(text: "3 new", tone: .warning)
            PrimaryButton("Checkout", kind: .primary) { checkout() }
            PrimaryButton("Pay \\(total(1, 2))", kind: .secondary, isLoading: true) {}
            PrimaryButton("Hi \\(name ?? "you")", kind: .secondary) {}
            // PrimaryButton("commented", kind: .destructive) {}
            Text("PrimaryButton(\\"in a string\\")")
            Button("Refresh") {}
                .sheet(isPresented: .constant(false)) { Text("Sheet") }
            CardView { Text("Summary") }
                .elevated()
        }
    }

    func checkout() {}
    func total(_ a: Int, _ b: Int) -> Int { a + b }
}
`,
  "Shop/Screens/SettingsScreen.swift": `import SwiftUI

struct SettingsScreen: View {
    @State private var name = "Ana"

    var body: some View {
        Form {
            FieldRow(label: "Name", text: $name)
            BadgeView(text: "Pro", tone: .success)
            PrimaryButton("Sign out", kind: .destructive) {}
            GhostButton(title: "Help") {}
            Button("Save") {}.buttonStyle(.primary)
            CardView { Toggle("Push", isOn: .constant(true)) }
            Theme.PrimaryButton("member, not the part") {}
        }
    }
}

private enum Theme {
    @MainActor static func PrimaryButton(_ title: String, action: () -> Void) -> Text { Text(title) }
}
`,
  "ShopTests/ShopTests.swift": `import XCTest
final class ShopTests: XCTestCase { func testOne() { _ = PrimaryButton("test") {} } }
`,
  ".build/checkouts/Lib/Sources/Lib/LibButton.swift": "struct LibButton: View { var body: some View { Text(\"x\") } }\n",
  "design-canvas/ios/DesignCanvas.swift": "struct CanvasSlot: View { var body: some View { EmptyView() } }\n",
};

/* Two captured screens of the main canvas, each stamped with the Swift files it is made of, and no record of what drew what. */
function withShots(root) {
  const shots = [
    { screenId: "orders", file: "orders.png", w: 402, h: 874, stamp: { sources: { "Shop/Screens/OrdersScreen.swift": "a1", "app/globals.css": "missing" } } },
    { screenId: "settings", file: "settings.png", w: 402, h: 874, stamp: { sources: { "Shop/Screens/SettingsScreen.swift": "b2" } } },
  ];
  mkdirSync(path.join(root, "design-canvas", "shots", "main"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "shots", "main", "manifest.json"), JSON.stringify({ viewport: { w: 402, h: 874 }, shots }));
  return path.join(root, "design-canvas");
}

const iosAdapter = { platform: "ios", file: "ios.mjs", stack: null, sourceIndex: swiftIndex };
const indexOf = (root) => buildIndex({ root, registry: null, adapter: iosAdapter });

/* ------------------------------------------------------------------ one file */

test("the parts a file declares: views, styles, modifiers and UIKit controls; never the app, a preview or a model", () => {
  const read = readSwift(`import SwiftUI
struct Shop: App { var body: some Scene { WindowGroup { Text("x") } } }
struct Model: Codable { let id: Int }
struct PrimaryButton: View { var body: some View { Button("x") {} } }
public struct BadgeView: View, Equatable { var body: some View { Text("x") } }
private struct Local: View { var body: some View { Text("y") } }
struct PrimaryStyle: ButtonStyle { func makeBody(configuration: Configuration) -> some View { configuration.label } }
struct Elevated: ViewModifier { func body(content: Content) -> some View { content } }
final class PillButton: UIButton {}
class OrdersViewController: UIViewController {}
struct BadgeView_Previews: PreviewProvider { static var previews: some View { BadgeView() } }
extension FieldRow: View { var body: some View { Text("z") } }
struct FieldRow { let label: String }
`);
  const parts = Object.fromEntries(read.parts.map((one) => [one.name, one]));
  assert.deepEqual(Object.keys(parts).sort(), ["BadgeView", "Elevated", "FieldRow", "Local", "PillButton", "PrimaryButton", "PrimaryStyle"]);
  assert.equal(parts.PrimaryButton.kind, "view");
  assert.equal(parts.PrimaryStyle.kind, "style");
  assert.equal(parts.PrimaryStyle.style, "buttonStyle");
  assert.equal(parts.Elevated.kind, "modifier");
  assert.equal(parts.PillButton.kind, "uikit");
  assert.deepEqual(parts.PillButton.conforms, ["UIButton"]);
  assert.equal(parts.Local.local, true, "a private part is its file's own");
  assert.equal(parts.BadgeView.local, false);
  assert.equal(parts.FieldRow.kind, "view", "a View conformance added by an extension makes a part");
  assert.equal(parts.PrimaryButton.line, 4);
});

test("variant props: a parameter typed with an enum the project declares, its plain cases; Bool switches; init order kept", () => {
  const read = readSwift(SHOP["Shop/Parts/PrimaryButton.swift"]);
  const part = read.parts.find((one) => one.name === "PrimaryButton");
  assert.deepEqual(read.enums["PrimaryButton.Kind"], ["primary", "secondary", "destructive"], "a case with associated values is not a variant");
  assert.deepEqual(part.props, { kind: ["primary", "secondary", "destructive"] });
  assert.deepEqual(part.switches, ["isLoading"]);
  assert.deepEqual(
    part.params[0].map((one) => [one.label, one.name, one.type, one.default]),
    [
      [null, "title", "String", null],
      ["kind", "kind", "Kind", ".primary"],
      ["isLoading", "isLoading", "Bool", "false"],
      ["action", "action", "() -> Void", null],
    ],
  );
  /* No init written: the memberwise one, from the stored properties a caller may set. */
  const field = readSwift(SHOP["Shop/Parts/FieldRow.swift"]).parts.find((one) => one.name === "FieldRow");
  assert.deepEqual(field.params[0].map((one) => [one.label, one.type]), [["label", "String"], ["text", "Binding<String>"]], "focus state is never a parameter");
  const badge = readSwift(SHOP["Shop/Parts/BadgeView.swift"]);
  assert.deepEqual(badge.enums["BadgeView.Tone"], ["neutral", "success", "warning"]);
  assert.deepEqual(badge.parts[0].props, { tone: ["neutral", "success", "warning"] });
});

test("previews: #Preview bodies and PreviewProvider bodies, with the literal state a preview declares", () => {
  const button = readSwift(SHOP["Shop/Parts/PrimaryButton.swift"]);
  assert.equal(button.previews.length, 1);
  const field = readSwift(SHOP["Shop/Parts/FieldRow.swift"]);
  assert.equal(field.previews[0].name, "Filled");
  assert.deepEqual(field.previews[0].states, { email: '"ana@example.com"' });
  const badge = readSwift(SHOP["Shop/Parts/BadgeView.swift"]);
  assert.equal(badge.previews.length, 1, "a PreviewProvider is a preview");
  assert.equal(badge.previews[0].provider, "BadgeView_Previews");
});

/* ------------------------------------------------------------------ the project */

test("the files read: app sources only, never tests, build output, packages, symlinks or the canvas", () => {
  const root = project(SHOP);
  const { files } = swiftFiles(root);
  assert.deepEqual(files, [
    "Shop/Parts/BadgeView.swift",
    "Shop/Parts/CardView.swift",
    "Shop/Parts/FieldRow.swift",
    "Shop/Parts/GhostButton.swift",
    "Shop/Parts/PillButton.swift",
    "Shop/Parts/PrimaryButton.swift",
    "Shop/Parts/PrimaryStyle.swift",
    "Shop/RootView.swift",
    "Shop/Screens/OrdersScreen.swift",
    "Shop/Screens/SettingsScreen.swift",
    "Shop/ShopApp.swift",
  ]);
});

test("call sites: what each caller hands a part, read from source; comments, strings, members and previews kept apart", () => {
  const root = project(SHOP);
  const source = swiftIndex(root, { rawTable: rawTableFor("ios") });
  const button = source.components["Shop/Parts/PrimaryButton.swift"];
  assert.deepEqual(button.exports, ["PrimaryButton"]);
  assert.deepEqual(button.importedBy, ["Shop/Screens/OrdersScreen.swift", "Shop/Screens/SettingsScreen.swift"]);
  assert.deepEqual(button.props, { kind: ["primary", "secondary", "destructive"] });
  assert.equal(button.doc, "The app's main call to action.");
  const part = button.swift.parts.PrimaryButton;
  const sites = part.sites.map((one) => [one.file.split("/").pop(), one.in, one.args.map((arg) => `${arg.label ?? "_"}=${arg.value.kind}:${arg.value.value ?? ""}`).join(" "), one.trailing.length]);
  assert.deepEqual(sites, [
    ["OrdersScreen.swift", "OrdersScreen", "_=string:Checkout kind=case:primary", 1],
    ["OrdersScreen.swift", "OrdersScreen", "_=expr: kind=case:secondary isLoading=bool:true", 1],
    ["OrdersScreen.swift", "OrdersScreen", "_=expr: kind=case:secondary", 1],
    ["SettingsScreen.swift", "SettingsScreen", "_=string:Sign out kind=case:destructive", 1],
  ]);
  assert.equal(part.sites[0].trailing[0].value.kind, "closure");
  assert.equal(part.sites[0].trailing[0].value.literal, false, "a closure that calls the screen's own code is not literal");
  assert.equal(part.sites[3].trailing[0].value.literal, true);
  assert.equal(part.sites[1].unsure, false, "an interpolation with no quotes inside is read surely");
  assert.equal(part.sites[2].unsure, true, "a quote inside an interpolation is where the pattern reader is unsure");
  assert.deepEqual(part.previews.map((one) => one.args.map((arg) => (arg.label ? `${arg.label}: ${arg.text}` : arg.text)).join(", ")), ['"Place order", kind: .primary', '"Cancel", kind: .secondary']);
  assert.ok(part.previews.every((one) => one.preview !== null));
  assert.match(button.example.text, /^PrimaryButton\("Checkout", kind: \.primary\) \{ checkout\(\) \}/);
  assert.equal(button.example.file, "Shop/Screens/OrdersScreen.swift");

  /* A binding a caller passes is its own state; a preview's state is a literal. */
  const field = source.components["Shop/Parts/FieldRow.swift"].swift.parts.FieldRow;
  assert.deepEqual(field.sites.map((one) => one.args[1].value), [
    { kind: "state", name: "query", initial: '""' },
    { kind: "state", name: "name", initial: '"Ana"' },
  ]);
  assert.deepEqual(field.previews[0].args[1].value, { kind: "state", name: "email", initial: '"ana@example.com"' });

  /* A style used through its shorthand, a modifier through its View extension. */
  const style = source.components["Shop/Parts/PrimaryStyle.swift"].swift.parts;
  assert.deepEqual(style.PrimaryStyle.sites.map((one) => [one.file, one.via]), [["Shop/Screens/SettingsScreen.swift", "buttonStyle(.primary)"]]);
  assert.deepEqual(style.Elevated.sites.map((one) => [one.file, one.via]), [["Shop/Screens/OrdersScreen.swift", "elevated()"]]);

  /* The test target's call is never read. */
  assert.ok(!Object.keys(source.components).some((file) => file.startsWith("ShopTests")));
});

test("raw controls per file, read with the iPhone table; a part's own file counts as the web's does", () => {
  const root = project(SHOP);
  const source = swiftIndex(root, { rawTable: rawTableFor("ios") });
  assert.deepEqual(source.raw["Shop/Screens/OrdersScreen.swift"], { Button: 1, ".sheet": 1 });
  assert.deepEqual(source.raw["Shop/Screens/SettingsScreen.swift"], { Button: 1, Toggle: 1 });
  assert.deepEqual(source.raw["Shop/Parts/GhostButton.swift"], { Button: 1 });
  assert.ok(source.files.includes("Shop/ShopApp.swift"));
  assert.ok(source.folders.includes("Shop/Parts"));
});

test("the component index takes the Swift reader through the adapter seam, its parts with their uses", () => {
  const root = project(SHOP);
  const index = indexOf(root);
  assert.deepEqual(Object.keys(index.components).sort(), [
    "Shop/Parts/BadgeView.swift",
    "Shop/Parts/CardView.swift",
    "Shop/Parts/FieldRow.swift",
    "Shop/Parts/GhostButton.swift",
    "Shop/Parts/PillButton.swift",
    "Shop/Parts/PrimaryButton.swift",
    "Shop/Parts/PrimaryStyle.swift",
  ]);
  assert.equal(index.components["Shop/Parts/PrimaryButton.swift"].importers, 2);
  assert.equal(index.components["Shop/Parts/PillButton.swift"].importers, 0);
  assert.deepEqual(index.components["Shop/Parts/PrimaryStyle.swift"].exports, ["Elevated", "PrimaryStyle"]);
  assert.deepEqual(index.raw["Shop/Screens/OrdersScreen.swift"], { Button: 1, ".sheet": 1 });
  assert.ok(index.rawJobs.Button === "button", "the index records the iPhone table it read with");
});

/* ------------------------------------------------------------------ the exact reader */

test("swiftc -dump-parse reads a call's labels and argument kinds exactly", { skip: !swiftc && "no Swift compiler on this machine" }, async () => {
  const root = project(SHOP);
  const calls = await exactCalls(path.join(root, "Shop/Screens/OrdersScreen.swift"));
  const buttons = calls.PrimaryButton;
  assert.equal(buttons.length, 3);
  assert.deepEqual(buttons[2].args.map((one) => [one.label, one.value.kind, one.value.value ?? null]), [
    [null, "expr", null],
    ["kind", "case", "secondary"],
    [null, "closure", null],
  ]);
  assert.deepEqual(buttons[0].args[0].value, { kind: "string", value: "Checkout" });
});

test("unsure sites are read again with the compiler; a sure one is left as it is", async () => {
  const root = project(SHOP);
  const index = indexOf(root);
  const seen = [];
  /* A stand-in for the compiler: it answers the one file it is asked about. */
  const run = async (file) => {
    seen.push(path.relative(root, file));
    return {
      PrimaryButton: [
        { args: [{ label: null, value: { kind: "string", value: "Checkout" } }, { label: "kind", value: { kind: "case", value: "primary" } }, { label: null, value: { kind: "closure", params: 0 } }] },
        { args: [{ label: null, value: { kind: "expr" } }, { label: "kind", value: { kind: "case", value: "secondary" } }, { label: "isLoading", value: { kind: "bool", value: true } }, { label: null, value: { kind: "closure", params: 0 } }] },
        { args: [{ label: null, value: { kind: "expr" } }, { label: "kind", value: { kind: "case", value: "secondary" } }, { label: null, value: { kind: "closure", params: 0 } }] },
      ],
    };
  };
  const changed = await refineSites(index, root, { run });
  assert.deepEqual(seen, ["Shop/Screens/OrdersScreen.swift"], "only the file with an unsure site is compiled");
  assert.equal(changed, 1);
  const site = index.components["Shop/Parts/PrimaryButton.swift"].swift.parts.PrimaryButton.sites[2];
  assert.equal(site.unsure, false);
  assert.equal(site.exact, true);
  assert.deepEqual(site.args.map((one) => one.label), [null, "kind"]);
  assert.equal(site.trailing.length, 1);
});

/* ------------------------------------------------------------------ the parts the screens use */

test("a part's job: its conformance, its name without View or Style, else the one control its body draws", () => {
  const root = project(SHOP);
  const index = indexOf(root);
  const jobs = Object.fromEntries(swiftParts(index).map(({ name, part }) => [name, partJob(name, part)]));
  assert.deepEqual(jobs, {
    BadgeView: "pill or badge",
    CardView: "card",
    Elevated: null,
    FieldRow: "text field",
    GhostButton: "button",
    PillButton: "button",
    PrimaryButton: "button",
    PrimaryStyle: "button",
  });
});

test("the parts the screens use, with no record of what drew what: reached from the screens' own files, shared by two", () => {
  const root = project(SHOP);
  const canvasDir = withShots(root);
  const index = indexOf(root);
  const parts = swiftScreenParts(index, canvasDir, ["main"]);
  assert.deepEqual(
    parts.map((one) => [one.part, one.file, one.screens, one.job]),
    [
      ["BadgeView", "Shop/Parts/BadgeView.swift", 2, "pill or badge"],
      ["CardView", "Shop/Parts/CardView.swift", 2, "card"],
      ["FieldRow", "Shop/Parts/FieldRow.swift", 2, "text field"],
      ["PrimaryButton", "Shop/Parts/PrimaryButton.swift", 2, "button"],
    ],
    "a part one screen uses (GhostButton, PrimaryStyle) or none (PillButton) is not the shared system",
  );
  const button = parts.find((one) => one.part === "PrimaryButton");
  assert.equal(button.local, false);
  assert.deepEqual([...button.use.screens].sort(), ["main/orders", "main/settings"]);
  assert.deepEqual(
    button.use.handed.map((one) => [one.screen, one.p, one.c ?? []]),
    [
      ["main/orders", { kind: "primary" }, ["Checkout"]],
      ["main/orders", { kind: "secondary", isLoading: true }, []],
      ["main/orders", { kind: "secondary" }, []],
      ["main/settings", { kind: "destructive" }, ["Sign out"]],
    ],
  );
  /* No canvas, no screens: no Design System yet, as on the web. A web index has no Swift parts: today's answer. */
  assert.equal(swiftScreenParts(index, path.join(root, "nothing-here"), []), null);
  assert.equal(swiftScreenParts({ components: { "components/ui/button.tsx": { exports: ["Button"] } } }, canvasDir, ["main"]), null);
});

test("a part reached only through another part is the screen's too", () => {
  const files = {
    ...SHOP,
    "Shop/Parts/OrderRow.swift": `import SwiftUI
struct OrderRow: View {
    let title: String
    var body: some View { HStack { Text(title); BadgeView(text: "Paid", tone: .success) } }
}
`,
    "Shop/Screens/OrdersScreen.swift": `import SwiftUI
struct OrdersScreen: View {
    var body: some View { List { OrderRow(title: "One") } }
}
`,
    "Shop/Screens/SettingsScreen.swift": `import SwiftUI
struct SettingsScreen: View {
    var body: some View { OrderRow(title: "Two") }
}
`,
  };
  const root = project(files);
  const index = indexOf(root);
  const parts = swiftScreenParts(index, withShots(root), ["main"]);
  const badge = parts.find((one) => one.part === "BadgeView");
  assert.equal(badge.screens, 2);
  assert.deepEqual(badge.use.handed.map((one) => one.screen).sort(), ["main/orders", "main/settings"]);
});

/* ------------------------------------------------------------------ the specimens */

function shopSets(root) {
  const canvasDir = withShots(root);
  const index = indexOf(root);
  const drawn = swiftScreenParts(index, canvasDir, ["main"]);
  const readFile = (file) => {
    try {
      return SHOP[file] ?? null;
    } catch {
      return null;
    }
  };
  return { index, sets: setsFor(index, { fileFrom: () => null, readFile, drawn, specimen: "native", platform: "ios" }) };
}

test("the iPhone sets: variants from the enum each screen hands, the phone's columns", () => {
  const root = project(SHOP);
  const { sets } = shopSets(root);
  const button = sets.find((one) => one.part === "PrimaryButton");
  assert.deepEqual(button.columns, ["default", "disabled", "busy", "dark", "large-text"]);
  assert.equal(button.busy, "isLoading");
  assert.deepEqual(button.variants.map((one) => one.id).sort(), ["destructive", "primary", "secondary"]);
  const field = sets.find((one) => one.part === "FieldRow");
  assert.deepEqual(field.columns, ["default", "disabled", "dark", "large-text"]);
});

test("each cell's call: the part's preview first, then the commonest literal call site, its look set from the variant", () => {
  const root = project(SHOP);
  const { index, sets } = shopSets(root);
  const out = specimenSwift(sets, index);
  assert.equal(out.file, SPECIMEN_FILE);
  const cell = (id) => out.cells.find((one) => one.id === id);
  assert.equal(cell("canvas-cell:primary-button/primary/default").call, 'PrimaryButton("Place order", kind: .primary) {}');
  assert.equal(cell("canvas-cell:primary-button/primary/default").from, "preview");
  assert.equal(cell("canvas-cell:primary-button/secondary/default").call, 'PrimaryButton("Cancel", kind: .secondary) {}');
  assert.equal(cell("canvas-cell:primary-button/destructive/default").call, 'PrimaryButton("Sign out", kind: .destructive) {}');
  assert.equal(cell("canvas-cell:primary-button/destructive/default").from, "call site");
  assert.equal(cell("canvas-cell:primary-button/primary/busy").call, 'PrimaryButton("Place order", kind: .primary, isLoading: true) {}', "Busy sets the part's own busy switch, in its place");
  assert.match(cell("canvas-cell:primary-button/primary/disabled").code, /\.disabled\(true\)/);
  assert.match(cell("canvas-cell:primary-button/primary/dark").code, /\.environment\(\\\.colorScheme, \.dark\)/);
  assert.match(cell("canvas-cell:primary-button/primary/large-text").code, /\.dynamicTypeSize\(\.accessibility2\)/);
  /* A binding becomes a constant: the preview's literal state, or the caller's literal start value. */
  assert.equal(cell("canvas-cell:field-row/default/default").call, 'FieldRow(label: "Email", text: .constant("ana@example.com"))');
  /* A badge from its PreviewProvider, the other tone from a screen's literal call. */
  assert.equal(cell("canvas-cell:badge-view/success/default").call, 'BadgeView(text: "New", tone: .success)');
  assert.equal(cell("canvas-cell:badge-view/warning/default").call, 'BadgeView(text: "3 new", tone: .warning)');
  /* A card's content is its caller's: never drawn alone, cut from its screens. */
  assert.ok(!out.cells.some((one) => one.set === "card-view"));
  /* Every cell carries its mark, and the file says what it is. */
  for (const one of out.cells) assert.ok(out.text.includes(`"${one.id}"`), one.id);
  assert.match(out.text, /^\/\/ design-canvas/);
  assert.match(out.text, /enum CanvasSpecimens/);
  assert.match(out.text, /static func cells\(in sets: \[String\]\) -> \[Cell\]/);
});

test("a variant with no literal call anywhere is left out and said, never drawn with made-up content", () => {
  const files = {
    ...SHOP,
    "Shop/Screens/OrdersScreen.swift": `import SwiftUI
struct OrdersScreen: View {
    let order: Order
    var body: some View { GhostButton(title: order.title) { order.pay() } }
}
`,
    "Shop/Screens/SettingsScreen.swift": `import SwiftUI
struct SettingsScreen: View {
    let user: User
    var body: some View { GhostButton(title: user.name) {} }
}
`,
  };
  const root = project(files);
  const canvasDir = withShots(root);
  const index = indexOf(root);
  const drawn = swiftScreenParts(index, canvasDir, ["main"]);
  const sets = setsFor(index, { fileFrom: () => null, readFile: (file) => files[file] ?? null, drawn, specimen: "native", platform: "ios" });
  const out = specimenSwift(sets, index);
  assert.equal(out.cells.length, 0);
  assert.deepEqual(out.left, [{ set: "ghost-button", variant: "default", why: "no preview and no call site with literal arguments" }]);
});

test("a UIKit part is hosted in a representable; Disabled turns its control off", () => {
  const files = {
    ...SHOP,
    "Shop/Screens/OrdersScreen.swift": `import UIKit
final class OrdersScreen: UIViewController {
    override func viewDidLoad() { view.addSubview(PillButton(title: "Track")) }
}
`,
    "Shop/Screens/SettingsScreen.swift": `import UIKit
final class SettingsScreen: UIViewController {
    override func viewDidLoad() { view.addSubview(PillButton(title: "Track")) }
}
`,
  };
  const root = project(files);
  const index = indexOf(root);
  const drawn = swiftScreenParts(index, withShots(root), ["main"]);
  assert.deepEqual(drawn.map((one) => one.part), ["PillButton"]);
  const sets = setsFor(index, { fileFrom: () => null, readFile: (file) => files[file] ?? null, drawn, specimen: "native", platform: "ios" });
  const out = specimenSwift(sets, index);
  const disabled = out.cells.find((one) => one.id === "canvas-cell:pill-button/default/disabled");
  assert.match(disabled.code, /CanvasSpecimenUIKit \{ let view = PillButton\(title: "Track"\); view\.isEnabled = false; return view \}/);
  assert.match(out.text, /struct CanvasSpecimenUIKit<V: UIView>: UIViewRepresentable/);
});

test("the generated specimens type-check against the project's parts", { skip: !swiftc && "no Swift compiler on this machine" }, () => {
  const root = project(SHOP);
  const { index, sets } = shopSets(root);
  const out = specimenSwift(sets, index);
  const generated = path.join(root, "design-canvas", out.file);
  mkdirSync(path.dirname(generated), { recursive: true });
  writeFileSync(generated, out.text);
  const sources = swiftFiles(root).files.filter((file) => !file.endsWith("ShopApp.swift")).map((file) => path.join(root, file));
  const sdk = execFileSync("xcrun", ["--sdk", "iphonesimulator", "--show-sdk-path"], { encoding: "utf8" }).trim();
  try {
    execFileSync("xcrun", ["swiftc", "-typecheck", "-sdk", sdk, "-target", "arm64-apple-ios17.0-simulator", "-swift-version", "6", ...sources, generated], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    assert.fail(`the generated specimens do not type-check:\n${String(error.stderr ?? error.message).slice(0, 4000)}`);
  }
});
