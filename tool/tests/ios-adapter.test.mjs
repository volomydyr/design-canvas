/**
 * The iPhone adapter (`tool/platforms/ios.mjs`) and its options (`tool/ios/options.mjs`): the install plan for a project made with
 * Xcode 16 or later (links in the synchronized folder) and for an older one (marked lines in the project file, marked again after
 * Xcode drops them), the one start line, the settings of a new canvas pinned to an iPhone 17 Pro, the Debug-only canvas files, the
 * option registry and check, compiler messages named by the option file, prepare (build, install, permissions), the driver, the
 * routes, the source index and the Design System registry in the runtime's shape.
 *
 *   node --test tool/tests/ios-adapter.test.mjs
 *
 * Everything runs in throwaway folders against stand-in commands. With Xcode on the Mac, three checks run the Swift compiler on
 * single files or a handful of them (no app is built, no simulator started): an option parsed with `swiftc -parse`, the five canvas
 * files with a sample app, an option registry and a generated Design System registry type-checked for the iPhone simulator in
 * Debug and in Release, and the Release object of the runtime read for the canvas's symbols, which it must not have. Run this
 * file through the shared heavy-job lock when other jobs share the machine.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildIndex } from "../components.mjs";
import { compileErrors } from "../ios/build.mjs";
import { buildProblem, lintSwiftOption, OPTION, optionErrors, optionRegistry, optionTypeName, REGISTRY_FILE } from "../ios/options.mjs";
import { specimenSwift } from "../ios/specimens.mjs";
import { swiftIndex } from "../lang/swift.mjs";
import { adapterFor } from "../platforms/index.mjs";
import ios, {
  CANVAS_FILES,
  canvasPhoneOf,
  cellView,
  debugOnlyRuntime,
  debugOnlyStarter,
  EMPTY_SPECIMENS,
  findEntry,
  parsePlist,
  PROJECT_CANVAS_LINE,
  withStartLine,
} from "../platforms/ios.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const STUB = readFileSync(path.join(SKILL, "stubs", "ios", "DesignCanvas.swift"), "utf8");
const seams = await import(path.join(SKILL, "scripts", "seams.mjs"));
const inProject = await import(path.join(SKILL, "scripts", "in-project.mjs"));
const overlay = await import(path.join(SKILL, "tool", "overlay.mjs"));

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function project(files) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-ios-adapter-")));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}
const swiftc = spawnSync("xcrun", ["--find", "swiftc"], { encoding: "utf8" }).status === 0;
const NO_XCODE = swiftc ? false : "Xcode's Swift compiler is not on this Mac (xcrun --find swiftc)";

/* ------------------------------------------------------------------ fixtures */

/** A project made with Xcode 16 or later: the app target compiles the synchronized folder Shop/. */
const SYNCED_PBXPROJ = `// !$*UTF8*$!
{
	archiveVersion = 1;
	classes = {
	};
	objectVersion = 77;
	objects = {

/* Begin PBXFileReference section */
		AA0000000000000000000001 /* Shop.app */ = {isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = Shop.app; sourceTree = BUILT_PRODUCTS_DIR; };
/* End PBXFileReference section */

/* Begin PBXFileSystemSynchronizedRootGroup section */
		AA0000000000000000000002 /* Shop */ = {
			isa = PBXFileSystemSynchronizedRootGroup;
			path = Shop;
			sourceTree = "<group>";
		};
/* End PBXFileSystemSynchronizedRootGroup section */

/* Begin PBXGroup section */
		AA0000000000000000000003 = {
			isa = PBXGroup;
			children = (
				AA0000000000000000000002 /* Shop */,
				AA0000000000000000000004 /* Products */,
			);
			sourceTree = "<group>";
		};
		AA0000000000000000000004 /* Products */ = {
			isa = PBXGroup;
			children = (
				AA0000000000000000000001 /* Shop.app */,
			);
			name = Products;
			sourceTree = "<group>";
		};
/* End PBXGroup section */

/* Begin PBXNativeTarget section */
		AA0000000000000000000005 /* Shop */ = {
			isa = PBXNativeTarget;
			buildConfigurationList = AA0000000000000000000010 /* Build configuration list for PBXNativeTarget "Shop" */;
			buildPhases = (
				AA0000000000000000000006 /* Sources */,
			);
			buildRules = (
			);
			dependencies = (
			);
			fileSystemSynchronizedGroups = (
				AA0000000000000000000002 /* Shop */,
			);
			name = Shop;
			productName = Shop;
			productReference = AA0000000000000000000001 /* Shop.app */;
			productType = "com.apple.product-type.application";
		};
/* End PBXNativeTarget section */

/* Begin PBXProject section */
		AA0000000000000000000007 /* Project object */ = {
			isa = PBXProject;
			buildConfigurationList = AA0000000000000000000011 /* Build configuration list for PBXProject "Shop" */;
			mainGroup = AA0000000000000000000003;
			productRefGroup = AA0000000000000000000004 /* Products */;
			targets = (
				AA0000000000000000000005 /* Shop */,
			);
		};
/* End PBXProject section */

/* Begin PBXSourcesBuildPhase section */
		AA0000000000000000000006 /* Sources */ = {
			isa = PBXSourcesBuildPhase;
			buildActionMask = 2147483647;
			files = (
			);
			runOnlyForDeploymentPostprocessing = 0;
		};
/* End PBXSourcesBuildPhase section */

/* Begin XCBuildConfiguration section */
		AA0000000000000000000012 /* Debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				PRODUCT_BUNDLE_IDENTIFIER = com.acme.shop;
				PRODUCT_NAME = "$(TARGET_NAME)";
			};
			name = Debug;
		};
		AA0000000000000000000013 /* Release */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				PRODUCT_BUNDLE_IDENTIFIER = com.acme.shop;
				PRODUCT_NAME = "$(TARGET_NAME)";
			};
			name = Release;
		};
		AA0000000000000000000014 /* Debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				SWIFT_ACTIVE_COMPILATION_CONDITIONS = "DEBUG $(inherited)";
			};
			name = Debug;
		};
/* End XCBuildConfiguration section */

/* Begin XCConfigurationList section */
		AA0000000000000000000010 /* Build configuration list for PBXNativeTarget "Shop" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				AA0000000000000000000012 /* Debug */,
				AA0000000000000000000013 /* Release */,
			);
			defaultConfigurationName = Release;
		};
		AA0000000000000000000011 /* Build configuration list for PBXProject "Shop" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				AA0000000000000000000014 /* Debug */,
			);
			defaultConfigurationName = Release;
		};
/* End XCConfigurationList section */
	};
	rootObject = AA0000000000000000000007 /* Project object */;
}
`;

/** An older project (explicit file references), as Xcode writes one: the app target lists its files in its Sources phase. */
const OLDER_PBXPROJ = `// !$*UTF8*$!
{
	archiveVersion = 1;
	classes = {
	};
	objectVersion = 56;
	objects = {

/* Begin PBXBuildFile section */
		BB0000000000000000000001 /* AppDelegate.swift in Sources */ = {isa = PBXBuildFile; fileRef = BB0000000000000000000002 /* AppDelegate.swift */; };
/* End PBXBuildFile section */

/* Begin PBXFileReference section */
		BB0000000000000000000002 /* AppDelegate.swift */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = AppDelegate.swift; sourceTree = "<group>"; };
		BB0000000000000000000003 /* Legacy.app */ = {isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = Legacy.app; sourceTree = BUILT_PRODUCTS_DIR; };
		BB0000000000000000000004 /* Info.plist */ = {isa = PBXFileReference; lastKnownFileType = text.plist.xml; path = Info.plist; sourceTree = "<group>"; };
/* End PBXFileReference section */

/* Begin PBXGroup section */
		BB0000000000000000000005 = {
			isa = PBXGroup;
			children = (
				BB0000000000000000000006 /* Legacy */,
				BB0000000000000000000007 /* Products */,
			);
			sourceTree = "<group>";
		};
		BB0000000000000000000006 /* Legacy */ = {
			isa = PBXGroup;
			children = (
				BB0000000000000000000002 /* AppDelegate.swift */,
				BB0000000000000000000004 /* Info.plist */,
			);
			path = Legacy;
			sourceTree = "<group>";
		};
		BB0000000000000000000007 /* Products */ = {
			isa = PBXGroup;
			children = (
				BB0000000000000000000003 /* Legacy.app */,
			);
			name = Products;
			sourceTree = "<group>";
		};
/* End PBXGroup section */

/* Begin PBXNativeTarget section */
		BB0000000000000000000008 /* Legacy */ = {
			isa = PBXNativeTarget;
			buildConfigurationList = BB0000000000000000000010 /* Build configuration list for PBXNativeTarget "Legacy" */;
			buildPhases = (
				BB0000000000000000000009 /* Sources */,
			);
			buildRules = (
			);
			dependencies = (
			);
			name = Legacy;
			productName = Legacy;
			productReference = BB0000000000000000000003 /* Legacy.app */;
			productType = "com.apple.product-type.application";
		};
/* End PBXNativeTarget section */

/* Begin PBXProject section */
		BB0000000000000000000011 /* Project object */ = {
			isa = PBXProject;
			buildConfigurationList = BB0000000000000000000012 /* Build configuration list for PBXProject "Legacy" */;
			mainGroup = BB0000000000000000000005;
			productRefGroup = BB0000000000000000000007 /* Products */;
			targets = (
				BB0000000000000000000008 /* Legacy */,
			);
		};
/* End PBXProject section */

/* Begin PBXSourcesBuildPhase section */
		BB0000000000000000000009 /* Sources */ = {
			isa = PBXSourcesBuildPhase;
			buildActionMask = 2147483647;
			files = (
				BB0000000000000000000001 /* AppDelegate.swift in Sources */,
			);
			runOnlyForDeploymentPostprocessing = 0;
		};
/* End PBXSourcesBuildPhase section */

/* Begin XCBuildConfiguration section */
		BB0000000000000000000013 /* Debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				INFOPLIST_FILE = Legacy/Info.plist;
				PRODUCT_BUNDLE_IDENTIFIER = "com.acme.$(PRODUCT_NAME:rfc1034identifier)";
				PRODUCT_NAME = "$(TARGET_NAME)";
			};
			name = Debug;
		};
		BB0000000000000000000014 /* Debug */ = {
			isa = XCBuildConfiguration;
			buildSettings = {
				SWIFT_ACTIVE_COMPILATION_CONDITIONS = DEBUG;
			};
			name = Debug;
		};
/* End XCBuildConfiguration section */

/* Begin XCConfigurationList section */
		BB0000000000000000000010 /* Build configuration list for PBXNativeTarget "Legacy" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				BB0000000000000000000013 /* Debug */,
			);
			defaultConfigurationName = Debug;
		};
		BB0000000000000000000012 /* Build configuration list for PBXProject "Legacy" */ = {
			isa = XCConfigurationList;
			buildConfigurations = (
				BB0000000000000000000014 /* Debug */,
			);
			defaultConfigurationName = Debug;
		};
/* End XCConfigurationList section */
	};
	rootObject = BB0000000000000000000011 /* Project object */;
}
`;

const SHOP_APP = `import SwiftUI

@main
struct ShopApp: App {
    var body: some Scene {
        WindowGroup { OrdersScreen() }
    }
}
`;
const PRIMARY_BUTTON = `import SwiftUI

/// The app's main call to action.
struct PrimaryButton: View {
    enum Kind { case primary, secondary }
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
    }
}

#Preview {
    PrimaryButton("Place order", kind: .primary) {}
}
`;
const PILL_BUTTON = `import UIKit

final class PillButton: UIButton {
    convenience init(title: String) {
        self.init(type: .system)
        setTitle(title, for: .normal)
    }
}
`;
const ORDERS_SCREEN = `import SwiftUI

struct OrdersScreen: View {
    var body: some View {
        VStack {
            Text("Your orders")
            PrimaryButton("Checkout", kind: .secondary) {}
        }
    }
}
`;
const SETTINGS_SCREEN = `import UIKit

final class SettingsScreen: UIViewController {
    override func viewDidLoad() {
        view.addSubview(PillButton(title: "Track"))
    }
}
`;
const SIMCTL_LIST = JSON.stringify({
  devices: {
    "com.apple.CoreSimulator.SimRuntime.iOS-26-2": [
      { udid: "11111111-0000-0000-0000-000000000001", name: "iPhone 17 Pro", deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro", isAvailable: true },
      { udid: "11111111-0000-0000-0000-000000000002", name: "iPhone 17", deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-17", isAvailable: true },
    ],
    "com.apple.CoreSimulator.SimRuntime.iOS-27-1": [
      { udid: "11111111-0000-0000-0000-000000000003", name: "iPhone 17 Pro", deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro", isAvailable: true },
      { udid: "11111111-0000-0000-0000-000000000004", name: "iPad Pro 13-inch (M5)", deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M5", isAvailable: true },
    ],
  },
});
const WITH_OWN_PHONE = JSON.stringify({
  devices: {
    ...JSON.parse(SIMCTL_LIST).devices,
    "com.apple.CoreSimulator.SimRuntime.iOS-27-2": [{ udid: "22222222-0000-0000-0000-000000000009", name: "Design Canvas iPhone 17 Pro", deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro", isAvailable: true }],
  },
});
const listing = (stdout) => async (file, args) => {
  assert.equal(file, "xcrun");
  assert.deepEqual(args, ["simctl", "list", "devices", "available", "--json"], "the plan only lists the phones: it never creates or boots one");
  return { ok: true, stdout };
};

function syncedShop(extra = {}) {
  return project({
    "Shop.xcodeproj/project.pbxproj": SYNCED_PBXPROJ,
    "Shop/ShopApp.swift": SHOP_APP,
    "Shop/Parts/PrimaryButton.swift": PRIMARY_BUTTON,
    "Shop/Parts/PillButton.swift": PILL_BUTTON,
    "Shop/Screens/OrdersScreen.swift": ORDERS_SCREEN,
    "Shop/Screens/SettingsScreen.swift": SETTINGS_SCREEN,
    ...extra,
  });
}

const APP_DELEGATE = `import UIKit

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        return true
    }
}
`;
const INFO_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
	<key>CFBundleURLTypes</key>
	<array>
		<dict>
			<key>CFBundleURLSchemes</key>
			<array>
				<string>legacy</string>
			</array>
		</dict>
	</array>
</dict>
</plist>
`;
function olderApp() {
  return project({ "Legacy.xcodeproj/project.pbxproj": OLDER_PBXPROJ, "Legacy/AppDelegate.swift": APP_DELEGATE, "Legacy/Info.plist": INFO_PLIST });
}

/* ------------------------------------------------------------------ the adapter as the registry loads it */

test("an iPhone project loads this adapter: device capture and explorer, slots, pages, the Design System, Open on the device, runtime network rules", async () => {
  const root = syncedShop();
  const adapter = await adapterFor(root, { settings: {} });
  assert.equal(adapter.id, "ios");
  assert.equal(adapter.file, path.join(SKILL, "tool", "platforms", "ios.mjs"));
  assert.deepEqual(adapter.capabilities, { capture: "device", explorer: "device", slot: true, page: true, specimen: true, system: true, openProof: "device", network: "runtime", abortsWrites: false });
  assert.equal(adapter.option.ext, ".swift");
  assert.equal(adapter.option.file(2, "compact"), "2-compact.swift");
  assert.ok(adapter.option.pattern.test("2-compact.swift") && !adapter.option.pattern.test("2-compact.tsx") && !adapter.option.pattern.test("inside.swift"));
  assert.equal(adapter.option.idOf("/x/2-compact.swift"), "2-compact");
  for (const hook of ["lintOption", "routeFiles", "sourceIndex", "installPlan", "prepare", "openDriver", "specimenSource", "option"]) assert.ok(adapter[hook], hook);
});

/* ------------------------------------------------------------------ the install plan, Xcode 16 and later */

test("a synchronized project: five canvas files under design-canvas/, five links in the app folder, the start line, nothing in the project file", async () => {
  const root = syncedShop();
  const plan = await ios.installPlan({ root, skill: SKILL, settings: null, fresh: true, run: listing(WITH_OWN_PHONE) });
  const byPath = new Map(plan.files.map((one) => [one.path, one]));
  for (const one of CANVAS_FILES) {
    assert.ok(byPath.has(one.path), one.path);
    assert.equal(byPath.get(one.path).overwrite, one.make === "runtime", `${one.path}: the runtime is kept current, the rest are written once`);
    const link = byPath.get(`Shop/DesignCanvas/${one.link}`);
    assert.ok(link, `a link for ${one.path}`);
    assert.equal(path.resolve(root, "Shop/DesignCanvas", link.link), path.join(root, one.path), "the link points at the canvas's file, relative");
  }
  assert.equal(plan.files.length, 10);
  assert.equal(plan.localLines.length, 1, "only the start line: a synchronized folder needs no project file edit");
  assert.equal(plan.localLines[0].file, "Shop/ShopApp.swift");
  assert.deepEqual(plan.kit, ["types.ts", "system.ts"]);
  assert.deepEqual(plan.settings, {
    xcode: { project: "Shop.xcodeproj", scheme: "Shop", appFolder: "Shop" },
    simulator: { driver: "xcuitest", bundleId: "com.acme.shop", device: "22222222-0000-0000-0000-000000000009" },
  });
  assert.deepEqual(plan.todo, []);
});

test("the plan written by the installer's own writers: links that resolve to the canvas's files, the start line marked, an existing canvas keeps its settings", async () => {
  const root = syncedShop({ "design-canvas/settings.json": `${JSON.stringify({ xcode: { project: "Shop.xcodeproj", scheme: "Shop", appFolder: "Shop" }, simulator: { driver: "xcuitest", bundleId: "com.acme.shop" } })}\n` });
  const { plan, problems } = await inProject.installPlanOf(root, SKILL, { needs: {} });
  assert.deepEqual(problems, []);
  assert.deepEqual(plan.settings, {}, "settings are written only for a new canvas");
  inProject.writePlanFiles(root, plan);
  for (const one of CANVAS_FILES) assert.equal(realpathSync(path.join(root, "Shop/DesignCanvas", one.link)), path.join(root, one.path));
  const lines = seams.writeLocalLines(root, plan.localLines, { label: "iPhone" });
  assert.deepEqual(lines.refused, []);
  assert.deepEqual(lines.written, ["Shop/ShopApp.swift"]);
  assert.match(readFileSync(path.join(root, "Shop/ShopApp.swift"), "utf8"), /struct ShopApp: App \{\n {4}init\(\) \{ DesignCanvas\.start\(\) \} \/\/ design-canvas:local\n/);
  assert.deepEqual(inProject.planFileProblems(root, plan), []);
  assert.deepEqual(inProject.planAppFiles(plan), CANVAS_FILES.map((one) => `Shop/DesignCanvas/${one.link}`), "the links, and only they, go in the repository's exclude list");
  /* A second install changes nothing. */
  assert.deepEqual(seams.writeLocalLines(root, plan.localLines, { label: "iPhone" }).written, []);
});

test("the canvas's phone: its own simulator by name, else the iPhone 17 Pro on the newest iOS, said in a to-do", async () => {
  assert.deepEqual(canvasPhoneOf(WITH_OWN_PHONE), { udid: "22222222-0000-0000-0000-000000000009", name: "Design Canvas iPhone 17 Pro", os: "27.2", own: true });
  assert.deepEqual(canvasPhoneOf(SIMCTL_LIST), { udid: "11111111-0000-0000-0000-000000000003", name: "iPhone 17 Pro", os: "27.1", own: false });
  assert.equal(canvasPhoneOf(JSON.stringify({ devices: {} })), null);
  const root = syncedShop();
  const plan = await ios.installPlan({ root, skill: SKILL, fresh: true, run: listing(SIMCTL_LIST) });
  assert.equal(plan.settings.simulator.device, "11111111-0000-0000-0000-000000000003");
  assert.equal(plan.todo.length, 1);
  assert.match(plan.todo[0], /xcrun simctl create "Design Canvas iPhone 17 Pro" com\.apple\.CoreSimulator\.SimDeviceType\.iPhone-17-Pro/);
});

test("a folder of the app's own under the canvas's folder name is never overwritten: a to-do instead", async () => {
  const root = syncedShop({ "Shop/DesignCanvas/Theme.swift": "struct Theme {}\n" });
  const plan = await ios.installPlan({ root, skill: SKILL, fresh: false, settings: {} });
  assert.ok(!plan.files.some((one) => one.path.startsWith("Shop/DesignCanvas/")));
  assert.match(plan.todo.join("\n"), /Shop\/DesignCanvas already holds files of the app's own/);
});

test("a Debug configuration without DEBUG is a to-do: the canvas's part would stay off in its own build", async () => {
  const root = syncedShop({ "Shop.xcodeproj/project.pbxproj": SYNCED_PBXPROJ.replace('SWIFT_ACTIVE_COMPILATION_CONDITIONS = "DEBUG $(inherited)";', 'SWIFT_ACTIVE_COMPILATION_CONDITIONS = "$(inherited)";') });
  const plan = await ios.installPlan({ root, skill: SKILL, fresh: false, settings: {} });
  assert.match(plan.todo.join("\n"), /does not define DEBUG for Swift/);
  /* The target's own value takes the project's DEBUG through $(inherited). */
  const inherited = syncedShop({
    "Shop.xcodeproj/project.pbxproj": SYNCED_PBXPROJ.replace("PRODUCT_BUNDLE_IDENTIFIER = com.acme.shop;\n\t\t\t\tPRODUCT_NAME", 'PRODUCT_BUNDLE_IDENTIFIER = com.acme.shop;\n\t\t\t\tSWIFT_ACTIVE_COMPILATION_CONDITIONS = "$(inherited) EXTRA";\n\t\t\t\tPRODUCT_NAME'),
  });
  assert.deepEqual((await ios.installPlan({ root: inherited, skill: SKILL, fresh: false, settings: {} })).todo, []);
});

/* ------------------------------------------------------------------ the install plan, an older project */

test("an older project: links under design-canvas/ios/app and marked project lines that put them in the app target", async () => {
  const root = olderApp();
  const plan = await ios.installPlan({ root, skill: SKILL, fresh: true, run: listing(WITH_OWN_PHONE) });
  const links = plan.files.filter((one) => one.link !== undefined).map((one) => one.path);
  assert.deepEqual(links, CANVAS_FILES.map((one) => `design-canvas/ios/app/${one.link}`));
  assert.deepEqual(inProject.planAppFiles(plan), [], "nothing in the app's own folders: the project lines are local lines");
  assert.deepEqual(plan.settings.xcode, { project: "Legacy.xcodeproj", scheme: "Legacy", urlScheme: "legacy" });
  assert.equal(plan.settings.simulator.bundleId, "com.acme.Legacy", "$(PRODUCT_NAME:rfc1034identifier) read through $(TARGET_NAME)");
  const entry = plan.localLines.find((one) => one.file === "Legacy.xcodeproj/project.pbxproj");
  assert.ok(entry);
  assert.equal(entry.canvasLine, PROJECT_CANVAS_LINE);

  const after = entry.add(OLDER_PBXPROJ);
  assert.equal(seams.addedLinesProblem(OLDER_PBXPROJ, after), null, "only added lines, each one marked");
  assert.equal(after.split("\n").length - OLDER_PBXPROJ.split("\n").length, 5 + 5 + 1 + 1 + 5);
  assert.ok(entry.has(after) && !entry.has(OLDER_PBXPROJ));
  for (const line of after.split("\n").filter((one) => !OLDER_PBXPROJ.includes(one))) assert.match(line, PROJECT_CANVAS_LINE, `every canvas line names the canvas, so it can be marked again: ${line}`);

  /* The edited file still reads, and the app target compiles the five links. */
  const tree = parsePlist(after);
  const objects = tree.objects;
  const phase = objects.BB0000000000000000000009;
  assert.equal(phase.files.length, 6);
  assert.equal(objects[phase.files[5]].fileRef, "BB0000000000000000000002", "the team's own file stays in the phase");
  const refs = phase.files.slice(0, 5).map((id) => objects[objects[id].fileRef]);
  assert.deepEqual(
    refs.map((one) => [one.name, one.path, one.sourceTree]),
    CANVAS_FILES.map((one) => [one.link, `design-canvas/ios/app/${one.link}`, "SOURCE_ROOT"]),
  );
  assert.equal(objects.BB0000000000000000000005.children.length, 3);
  const group = objects[objects.BB0000000000000000000005.children[0]];
  assert.equal(group.name, "DesignCanvas");
  assert.equal(group.children.length, 5);
});

test("an older project's lines: written by the installer, marked again after Xcode saves the project without them, named by the check until then", async () => {
  const root = olderApp();
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "add", "-A"], { cwd: root });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base"], { cwd: root });
  const plan = await ios.installPlan({ root, skill: SKILL, fresh: false, settings: {} });
  const done = seams.writeLocalLines(root, plan.localLines, { label: "iPhone" });
  assert.deepEqual(done.refused, []);
  assert.deepEqual(done.written.sort(), ["Legacy.xcodeproj/project.pbxproj", "Legacy/AppDelegate.swift"]);
  assert.match(readFileSync(path.join(root, "Legacy/AppDelegate.swift"), "utf8"), /didFinishLaunchingWithOptions[^\n]*\{\n {8}DesignCanvas\.start\(\) \/\/ design-canvas:local\n {8}return true/);

  /* Xcode saves the project and drops every comment it did not write. */
  const file = path.join(root, "Legacy.xcodeproj/project.pbxproj");
  writeFileSync(file, readFileSync(file, "utf8").replaceAll(" /* design-canvas:local */", ""));
  const { unmarked } = seams.localLineProblems(root, plan.localLines);
  assert.equal(unmarked.length, 17, "the check names each canvas line that lost its mark");
  /* Until then a push of that file is refused: its file references name the canvas folder (the pre-push scan's own rule). */
  const stripped = readFileSync(file, "utf8").split("\n").filter((line) => !OLDER_PBXPROJ.includes(line));
  const refused = stripped.filter((line) => overlay.forbiddenIn("Legacy.xcodeproj/project.pbxproj", line)?.what === "a reference into the canvas folder");
  assert.equal(refused.length, 5, stripped.join("\n"));
  const again = seams.writeLocalLines(root, plan.localLines, { label: "iPhone" });
  assert.deepEqual(again.marked, [{ file: "Legacy.xcodeproj/project.pbxproj", count: 17 }]);
  assert.deepEqual(again.written, [], "and adds nothing twice");
  assert.deepEqual(seams.localLineProblems(root, plan.localLines), { missing: [], unmarked: [] });
});

test("a project file with no place for the lines (a list on one line): the steps are printed instead", async () => {
  const oneLine = OLDER_PBXPROJ.replace(/(BB0000000000000000000009 \/\* Sources \*\/ = \{[\s\S]*?)files = \(\n\t+BB0000000000000000000001 \/\* AppDelegate.swift in Sources \*\/,\n\t+\);/, "$1files = (BB0000000000000000000001 /* AppDelegate.swift in Sources */, );");
  assert.notEqual(oneLine, OLDER_PBXPROJ);
  const root = project({ "Legacy.xcodeproj/project.pbxproj": oneLine, "Legacy/AppDelegate.swift": APP_DELEGATE });
  const plan = await ios.installPlan({ root, skill: SKILL, fresh: false, settings: {} });
  const done = seams.writeLocalLines(root, plan.localLines, { label: "iPhone" });
  assert.equal(readFileSync(path.join(root, "Legacy.xcodeproj/project.pbxproj"), "utf8"), oneLine, "the project file is left as it was");
  assert.match(done.todo.join("\n"), /Legacy\.xcodeproj\/project\.pbxproj: add the canvas's files to the app target by hand, in Xcode/);
});

/* ------------------------------------------------------------------ the start line */

test("the start line: a SwiftUI App with no init, with its own init, a one-line init, and a UIKit app delegate", () => {
  assert.equal(
    withStartLine("@main\nstruct A: App {\n  var body: some Scene { WindowGroup { V() } }\n}\n", "swiftui"),
    "@main\nstruct A: App {\n  init() { DesignCanvas.start() } // design-canvas:local\n  var body: some Scene { WindowGroup { V() } }\n}\n",
  );
  assert.equal(
    withStartLine('@main\nstruct A: App {\n    init() {\n        setUp()\n    }\n    var body: some Scene { WindowGroup { Text("x") } }\n}\n', "swiftui"),
    '@main\nstruct A: App {\n    init() {\n        DesignCanvas.start() // design-canvas:local\n        setUp()\n    }\n    var body: some Scene { WindowGroup { Text("x") } }\n}\n',
  );
  assert.equal(withStartLine("@main\nstruct A: App {\n  init() { setUp() }\n  var body: some Scene { WindowGroup { V() } }\n}\n", "swiftui"), null, "no line of its own: a to-do");
  assert.equal(withStartLine("@main struct A: App { var body: some Scene { WindowGroup { V() } } }\n", "swiftui"), null);
  assert.match(withStartLine(APP_DELEGATE, "uikit"), /-> Bool \{\n {8}DesignCanvas\.start\(\) \/\/ design-canvas:local\n {8}return true/);
  /* A nested init() inside another type of the same file is not the App's. */
  const nested = "@main\nstruct A: App {\n  struct Inner {\n    init() {\n    }\n  }\n  var body: some Scene { WindowGroup { V() } }\n}\n";
  assert.match(withStartLine(nested, "swiftui"), /struct A: App \{\n {2}init\(\) \{ DesignCanvas\.start\(\) \} \/\/ design-canvas:local\n {2}struct Inner/);
});

test("the entry: the @main App first, else the app delegate; a commented @main is not one", () => {
  const root = project({
    "A/Delegate.swift": APP_DELEGATE.replace("@main\n", ""),
    "A/Old.swift": "// @main\n// struct Old: App {}\n",
    "A/MyApp.swift": "import SwiftUI\n@main\nstruct MyApp: App {\n  var body: some Scene { WindowGroup { Text(\"x\") } }\n}\n",
  });
  assert.deepEqual(findEntry(root, ["A/Delegate.swift", "A/Old.swift", "A/MyApp.swift"]), { file: "A/MyApp.swift", kind: "swiftui", name: "MyApp" });
  assert.deepEqual(findEntry(root, ["A/Delegate.swift", "A/Old.swift"]), { file: "A/Delegate.swift", kind: "uikit", name: "application(_:didFinishLaunchingWithOptions:)" });
});

/* ------------------------------------------------------------------ Debug builds only */

test("every canvas file the app compiles is Debug only: the runtime with release stand-ins, the starters and registries wrapped whole", () => {
  const runtime = debugOnlyRuntime(STUB);
  const directives = runtime.split("\n").filter((line) => /^#(if|else|elseif|endif)\b/.test(line));
  assert.equal(directives[0], "#if DEBUG", "the first directive opens Debug");
  const code = runtime.split("\n").filter((line) => line.trim() !== "" && !line.trim().startsWith("//"));
  assert.equal(code[0], "#if DEBUG", "nothing compiles before it");
  assert.equal(code.at(-1), "#endif");
  const debugPart = runtime.slice(runtime.indexOf("#if DEBUG\n"), runtime.lastIndexOf("\n#else\n"));
  assert.ok(debugPart.includes("URLProtocol") && debugPart.includes("designCanvasAddress"), "the runtime is in the Debug part");
  const release = runtime.slice(runtime.lastIndexOf("\n#else\n"));
  assert.doesNotMatch(release, /URLProtocol|UserDefaults|ProcessInfo|UIWindow|NSClassFromString/, "the release stand-ins read nothing and add no window");
  assert.match(release, /static func start\(\) \{\}/);
  for (const one of CANVAS_FILES.filter((file) => file.make !== "runtime")) {
    const text = one.make === "starter" ? debugOnlyStarter(readFileSync(path.join(SKILL, one.from), "utf8")) : one.make === "options" ? optionRegistry([]).text : EMPTY_SPECIMENS;
    const lines = text.split("\n").filter((line) => line.trim() !== "" && !line.trim().startsWith("//"));
    assert.match(lines[0], /^#if DEBUG\b/, one.path);
    assert.equal(lines.at(-1), "#endif", one.path);
  }
});

/* ------------------------------------------------------------------ options */

const MAP_QUESTION = { id: "summary", states: [{ id: "default" }, { id: "empty" }] };
const GOOD_OPTION = `import SwiftUI

struct Option_checkout_summary_1_compact: View {
  static let label = "Compact summary"
  static let note = "One line per item"
  static let states = ["default", "empty"]
  let state: String
  let props: [String: Any]

  struct Line: View {
    let text: String
    var body: some View { Text(text) }
  }

  var body: some View {
    VStack {
      Line(text: "Your orders")
      PrimaryButton("Pay now", kind: .primary) {}
    }
  }
}
`;
const noParse = async () => [];
const lint = (text, extra = {}) =>
  lintSwiftOption("/p/design-canvas/project/explore/checkout/summary/1-compact.swift", {
    root: "/p",
    canvasDir: "/p/design-canvas",
    slug: "checkout",
    question: MAP_QUESTION,
    text,
    parse: noParse,
    names: new Set(["PrimaryButton", "OrderRow"]),
    words: "your orders pay",
    index: { components: { "Shop/Parts/PrimaryButton.swift": { swift: { parts: { PrimaryButton: { kind: "view", conforms: ["View"], bodyRaw: {} } } } } } },
    ...extra,
  });

test("an option file: one view type named for its key, its words and states as plain text, nothing else at the top", async () => {
  assert.equal(optionTypeName("checkout", "summary", "1-compact"), "Option_checkout_summary_1_compact");
  const good = await lint(GOOD_OPTION);
  assert.deepEqual(good.problems, []);
  assert.deepEqual(good.states, ["default", "empty"]);
  assert.deepEqual(good.fields, { label: "Compact summary", note: "One line per item" });
  assert.equal(good.page, false);
  assert.deepEqual(good.newCopy, ["Pay now"], "words the app never shows are new copy, not a problem");

  const named = await lint(GOOD_OPTION.replace("struct Option_checkout_summary_1_compact", "struct Compact"));
  assert.match(named.problems.join("\n"), /declares struct Compact at the top of the file/);
  assert.match(named.problems.join("\n"), /declares no struct Option_checkout_summary_1_compact: View/);
  const helper = await lint(`${GOOD_OPTION}\nprivate struct Row: View { var body: some View { EmptyView() } }\n`);
  assert.match(helper.problems.join("\n"), /:23: declares struct Row at the top of the file: an option is compiled inside the registry/);
  const order = await lint(GOOD_OPTION.replace("  let state: String\n  let props: [String: Any]\n", "  let props: [String: Any]\n  let state: String\n"));
  assert.match(order.problems.join("\n"), /`state` is declared after `props`/);
  const words = await lint(GOOD_OPTION.replace('static let note = "One line per item"', "static let note = summary()"));
  assert.match(words.problems.join("\n"), /no `static let note = "..."` written as plain text/);
  const states = await lint(GOOD_OPTION.replace('["default", "empty"]', '["empty", "loading"]'));
  assert.match(states.problems.join("\n"), /draws no "default", the main state/);
  assert.match(states.problems.join("\n"), /draws "loading", which the question map does not name/);
  const notes = await lint(GOOD_OPTION, { question: { ...MAP_QUESTION, notes: true } });
  assert.match(notes.problems.join("\n"), /no `static let pros = "..."`/);
});

test("an option's parts: the app's own, never one declared nowhere; a raw control only with the app's style for it or a reason", async () => {
  const nowhere = await lint(GOOD_OPTION.replace('PrimaryButton("Pay now", kind: .primary) {}', 'FancyButton("Pay") {}'));
  assert.match(nowhere.problems.join("\n"), /FancyButton is declared nowhere in the app/);
  const raw = await lint(GOOD_OPTION.replace('PrimaryButton("Pay now", kind: .primary) {}', 'Button("Pay") {}'));
  assert.match(raw.problems.join("\n"), /:18: a raw Button: the app draws this job \(button\) with its own part \(PrimaryButton\)/);
  const bespoke = await lint(GOOD_OPTION.replace('PrimaryButton("Pay now", kind: .primary) {}', '// design-canvas:bespoke a one-off tip jar the app has no part for\n      Button("Pay") {}'));
  assert.deepEqual(bespoke.problems, []);
  const styled = await lint(GOOD_OPTION.replace('PrimaryButton("Pay now", kind: .primary) {}', 'Button("Pay") {}.buttonStyle(.primary)'), {
    index: { components: { "S.swift": { swift: { parts: { PrimaryStyle: { kind: "style", conforms: ["ButtonStyle"], bodyRaw: {} } } } } } },
  });
  assert.deepEqual(styled.problems, [], "a raw Button dressed in the app's own button style is the app's button");
  const noPart = await lint(GOOD_OPTION.replace('PrimaryButton("Pay now", kind: .primary) {}', 'Toggle("On", isOn: .constant(true))'));
  assert.deepEqual(noPart.problems, [], "a raw control for a job the app has no part for is fine");
});

test("an option inside the real screen draws no navigation of its own and is never a page", async () => {
  const navigation = await lint(GOOD_OPTION.replace("    VStack {", "    NavigationStack {"), { inScreen: true });
  assert.match(navigation.problems.join("\n"), /a NavigationStack of its own: the real screen is drawn around this option/);
  const page = await lint(GOOD_OPTION.replace('  static let states', '  static let page = "/orders"\n  static let states'));
  assert.equal(page.page, "/orders");
  const pageInScreen = await lint(GOOD_OPTION.replace('  static let states', "  static let page = true\n  static let states"), { inScreen: true });
  assert.match(pageInScreen.problems.join("\n"), /never on a page of their own/);
  const shared = await lintSwiftOption("/p/design-canvas/project/explore/checkout/summary/inside.swift", { root: "/p", text: "", question: MAP_QUESTION, parse: noParse });
  assert.match(shared.problems[0], /an iPhone option has no shared page file/);
});

test("a parse error is a problem on the option's own line", async () => {
  const out = await lint(GOOD_OPTION, { parse: async (text, name) => (assert.equal(name, "1-compact.swift"), [{ line: 9, column: 3, message: "expected '}' in struct" }]) });
  assert.match(out.problems.join("\n"), /^design-canvas\/project\/explore\/checkout\/summary\/1-compact\.swift:9: does not parse: expected '\}' in struct$/m);
});

test("swiftc -parse of a broken option names its line", { skip: NO_XCODE, timeout: 120_000 }, async () => {
  const out = await lintSwiftOption("/p/design-canvas/project/explore/checkout/summary/1-compact.swift", {
    root: "/p",
    slug: "checkout",
    question: MAP_QUESTION,
    text: GOOD_OPTION.replace("var body: some View {\n    VStack {", "var body: some View {\n    VStack ("),
    names: new Set(["PrimaryButton"]),
    words: "",
    index: null,
  });
  assert.match(out.problems.join("\n"), /1-compact\.swift:\d+: does not parse: /);
});

test("the registry: every option inside it behind its own file and line, keyed by canvas, question and option, Debug only", () => {
  const root = project({
    "design-canvas/project/explore/checkout/summary/1-compact.swift": GOOD_OPTION,
    "design-canvas/project/explore/checkout/header/1-compact.swift": GOOD_OPTION.replaceAll("Option_checkout_summary_1_compact", "Option_checkout_header_1_compact"),
  });
  const file = (q) => path.join(root, `design-canvas/project/explore/checkout/${q}/1-compact.swift`);
  const options = ["summary", "header"].map((q) => ({ slug: "checkout", question: q, id: "1-compact", key: `checkout/${q}/1-compact`, file: file(q) }));
  const out = OPTION.registry([...options, { slug: "x", question: "y", id: "1-gone", key: "x/y/1-gone", file: path.join(root, "gone.swift") }], { canvasDir: path.join(root, "design-canvas") });
  assert.equal(out.file, REGISTRY_FILE);
  assert.match(out.text, /^#if DEBUG && canImport\(UIKit\)$/m);
  assert.match(out.text, /@objc\(DesignCanvasOptions\) final class CanvasOptions: NSObject, DesignCanvasOptionSource \{/);
  assert.match(out.text, /case "checkout\/header\/1-compact":\n {6}return Option_checkout_header_1_compact\.states\.contains\(state\) \? AnyView\(Option_checkout_header_1_compact\(state: state, props: props\)\) : nil/);
  for (const q of ["summary", "header"]) assert.ok(out.text.includes(`#sourceLocation(file: ${JSON.stringify(file(q))}, line: 1)\n${GOOD_OPTION.split("\n")[0]}`), q);
  assert.equal(out.text.match(/#sourceLocation\(\)/g).length, 2);
  assert.doesNotMatch(out.text, /1-gone/, "an option file that is gone is left out");
  assert.ok(out.text.trimEnd().endsWith("#endif"));
});

test("compiler messages in an option, read from the build log, are named by the option and its file", () => {
  const canvasDir = "/p/design-canvas";
  const log = [
    "/p/design-canvas/project/explore/checkout/summary/1-compact.swift:12:5: error: cannot find 'Foo' in scope",
    "/p/Shop/Orders.swift:3:1: error: expected declaration",
    "error: Signing for \"Shop\" requires a development team",
  ].join("\n");
  const errors = compileErrors(log);
  assert.deepEqual(optionErrors(errors, canvasDir), [{ key: "checkout/summary/1-compact", file: "design-canvas/project/explore/checkout/summary/1-compact.swift", line: 12, column: 5, message: "cannot find 'Foo' in scope" }]);
  assert.equal(
    buildProblem({ ok: false, why: "the Debug build failed: 1-compact.swift:12:5: cannot find 'Foo' in scope", errors }, canvasDir),
    "the Debug build failed in an exploration option, so fix the option file: option checkout/summary/1-compact (design-canvas/project/explore/checkout/summary/1-compact.swift:12:5): cannot find 'Foo' in scope",
  );
  assert.equal(buildProblem({ ok: false, why: "the Debug build failed: Orders.swift:3:1: expected declaration", errors: compileErrors(log.split("\n")[1]) }, canvasDir), "the Debug build failed: Orders.swift:3:1: expected declaration");
});

/* ------------------------------------------------------------------ prepare and the driver */

function fakeDevice({ booted = true } = {}) {
  const calls = [];
  return {
    calls,
    async ready() {
      return booted ? { ok: true, device: { id: "U1", name: "Design Canvas iPhone 17 Pro" } } : { ok: false, why: "Design Canvas iPhone 17 Pro is not running", fix: "xcrun simctl boot U1" };
    },
    async on(verb, args) {
      calls.push([...verb, ...args]);
      return { ok: true, stdout: "" };
    },
  };
}
/** Stand-in commands: this Mac's Xcode version. */
const xcodeAt = (version) => async (file, args) => (assert.deepEqual([file, ...args], ["xcodebuild", "-version"]), { ok: true, stdout: `Xcode ${version}\nBuild version 27B52\n` });
const SETTINGS = { xcode: { project: "Shop.xcodeproj", scheme: "Shop", appFolder: "Shop" }, simulator: { driver: "xcuitest", bundleId: "com.acme.shop" } };

function installedShop() {
  const root = syncedShop();
  for (const one of CANVAS_FILES) {
    mkdirSync(path.dirname(path.join(root, one.path)), { recursive: true });
    writeFileSync(path.join(root, one.path), "// canvas\n");
  }
  return root;
}

test("prepare: the phone running, the Debug build when stale and installed, every permission granted", async () => {
  const root = installedShop();
  const device = fakeDevice();
  const builds = [];
  const build = async (args) => (builds.push(args), { ok: true, rebuilt: true, installed: true, why: "Shop/ShopApp.swift changed", bundleId: "com.acme.shop" });
  const done = await ios.prepare({ root, settings: SETTINGS, device, build, run: xcodeAt("27.2") });
  assert.deepEqual(done, { rebuilt: true, why: "built in Debug (Shop/ShopApp.swift changed); installed on the phone; permissions granted" });
  assert.equal(builds.length, 1);
  assert.equal(builds[0].device, device);
  assert.deepEqual(device.calls, [["privacy", "grant", "all", "com.acme.shop"]]);
  assert.ok(existsSync(path.join(root, "design-canvas/generated/ios/CanvasOptions.swift")));
});

test("prepare refuses before any build: no settings, the canvas's files missing, the phone not running; a failed build names the option", async () => {
  const root = installedShop();
  const never = async () => assert.fail("no build");
  const run = xcodeAt("16.3");
  assert.match((await ios.prepare({ root, settings: {}, device: fakeDevice(), build: never, run })).error, /names no Xcode project and scheme/);
  assert.equal(
    (await ios.prepare({ root, settings: SETTINGS, device: fakeDevice(), build: never, run: xcodeAt("16.2") })).error,
    "the canvas's part in the app needs Xcode 16.3 or later (Swift 6.1), and this Mac has Xcode 16.2: update Xcode, then run this again",
  );
  rmSync(path.join(root, "design-canvas/ios/DesignCanvas.swift"));
  assert.match((await ios.prepare({ root, settings: SETTINGS, device: fakeDevice(), build: never, run })).error, /the canvas's files are not in the project \(design-canvas\/ios\/DesignCanvas\.swift\): run install-canvas\.mjs/);
  const ready = installedShop();
  assert.equal((await ios.prepare({ root: ready, settings: SETTINGS, device: fakeDevice({ booted: false }), build: never, run })).error, "Design Canvas iPhone 17 Pro is not running: start it with xcrun simctl boot U1, then run this again");
  const errors = compileErrors(`${path.join(ready, "design-canvas/project/explore/checkout/summary/1-compact.swift")}:4:2: error: cannot find 'Foo' in scope`);
  const failed = await ios.prepare({ root: ready, settings: SETTINGS, device: fakeDevice(), build: async () => ({ ok: false, why: "the Debug build failed", errors }), run });
  assert.match(failed.error, /option checkout\/summary\/1-compact \(design-canvas\/project\/explore\/checkout\/summary\/1-compact\.swift:4:2\): cannot find 'Foo' in scope/);
});

test("the driver: the one the settings name, its prepare granting every permission after its own", async () => {
  const device = fakeDevice();
  const driver = await ios.openDriver({ root: "/p", settings: { simulator: { driver: "fake", bundleId: "com.acme.shop" } }, device });
  assert.equal(driver.name, "fake");
  await driver.prepare();
  assert.deepEqual(device.calls, [["privacy", "grant", "all", "com.acme.shop"]]);
});

/* ------------------------------------------------------------------ routes and the source index */

test("routes: the addresses routes.swift shows a screen for, commented ones left out", () => {
  const root = project({
    "design-canvas/project/routes.swift": `switch address.path {\ncase "/orders/1":\n  return nil\ncase "/settings", "/settings/":\n  return nil\n// case "/old":\ndefault:\n  return nil\n}\n`,
  });
  assert.deepEqual(ios.routeFiles(root), [
    { route: "/orders/1", file: "design-canvas/project/routes.swift", dynamic: false },
    { route: "/settings", file: "design-canvas/project/routes.swift", dynamic: false },
    { route: "/settings/", file: "design-canvas/project/routes.swift", dynamic: false },
  ]);
  assert.deepEqual(ios.routeFiles(project({})), []);
});

test("the source index is the Swift reader's, and never reads the canvas's links", () => {
  const root = syncedShop();
  mkdirSync(path.join(root, "Shop/DesignCanvas"), { recursive: true });
  execFileSync("ln", ["-s", "../Parts/PrimaryButton.swift", path.join(root, "Shop/DesignCanvas/Copy.swift")]);
  const index = ios.sourceIndex(root, {});
  assert.deepEqual(index, swiftIndex(root, {}));
  assert.ok(index.components["Shop/Parts/PrimaryButton.swift"]?.swift?.parts?.PrimaryButton);
  assert.ok(!Object.keys(index.components).some((file) => file.includes("DesignCanvas")));
});

/* ------------------------------------------------------------------ the Design System registry */

const SETS = [
  {
    id: "primary-button",
    source: "Shop/Parts/PrimaryButton.swift",
    part: "PrimaryButton",
    busy: "isLoading",
    columns: ["default", "disabled", "busy", "dark", "large-text"],
    variants: [
      { id: "primary", replay: true, look: { kind: "primary" } },
      { id: "secondary", replay: true, look: { kind: "secondary" } },
    ],
  },
  { id: "pill-button", source: "Shop/Parts/PillButton.swift", part: "PillButton", columns: ["default", "disabled"], variants: [{ id: "default", replay: true, look: {} }] },
];
const shopIndex = (root) => buildIndex({ root, registry: null, adapter: { platform: "ios", file: "ios.mjs", stack: null, sourceIndex: swiftIndex } });

test("the Design System registry in the runtime's shape: one cell per variant and state, the part's own arguments, the sheet doing the rest", async () => {
  const root = syncedShop();
  const index = shopIndex(root);
  const read = specimenSwift(SETS, index);
  const out = await ios.specimenSource(SETS, { root, read: () => read });
  assert.equal(out.file, "generated/ios/CanvasSpecimens.swift");
  assert.match(out.text, /^#if DEBUG && canImport\(UIKit\)$/m);
  assert.match(out.text, /@objc\(DesignCanvasSpecimens\) final class CanvasSpecimens: NSObject, DesignCanvasSpecimenSource \{\n {2}static func cells\(_ sets: \[String\]\) -> \[DesignCanvasCell\] \{/);
  const cell = (set, variant, state) => {
    const hit = new RegExp(`DesignCanvasCell\\(set: "${set}", variant: "${variant}", state: "${state}", view: AnyView\\((.*)\\)\\),$`, "m").exec(out.text);
    return hit?.[1] ?? null;
  };
  assert.equal(cell("primary-button", "primary", "default"), 'PrimaryButton("Place order", kind: .primary) {}');
  assert.equal(cell("primary-button", "primary", "busy"), 'PrimaryButton("Place order", kind: .primary, isLoading: true) {}', "busy: the part's own busy arguments");
  assert.equal(cell("primary-button", "secondary", "dark"), 'PrimaryButton("Checkout", kind: .secondary) {}', "dark: the sheet sets the color scheme");
  assert.equal(cell("primary-button", "primary", "large-text"), 'PrimaryButton("Place order", kind: .primary) {}', "large text: the sheet sets the size");
  assert.equal(cell("pill-button", "default", "disabled"), 'CanvasSpecimenUIKit { let view = PillButton(title: "Track"); view.isEnabled = false; return view }', "a UIKit control is turned off by its own switch");
  assert.doesNotMatch(out.text, /canvasSpecimenCell|accessibilityIdentifier/, "the sheet marks every cell itself");
  assert.equal(out.text.match(/DesignCanvasCell\(set:/g).length, read.cells.length);
  assert.deepEqual(out.left, read.left);
  assert.equal(cellView({ id: "x", state: "default", code: "Foo()", call: "Foo()" }), "Foo()", "a cell the reader wrote without its mark keeps its call");
});

/* ------------------------------------------------------------------ the compiler: Debug and Release */

/** A small app using every local line, and the five canvas files as the install and the generators write them. */
async function compiledFiles(dir) {
  const root = syncedShop();
  const index = shopIndex(root);
  const specimens = await ios.specimenSource(SETS, { root, read: () => specimenSwift(SETS, index) });
  const optionFile = path.join(root, "design-canvas/project/explore/checkout/summary/1-compact.swift");
  mkdirSync(path.dirname(optionFile), { recursive: true });
  writeFileSync(optionFile, GOOD_OPTION);
  const registry = optionRegistry([{ slug: "checkout", question: "summary", id: "1-compact", key: "checkout/summary/1-compact", file: optionFile }]);
  const files = {
    "DesignCanvas.swift": debugOnlyRuntime(STUB),
    "DesignCanvasStates.swift": debugOnlyStarter(readFileSync(path.join(SKILL, "stubs/ios/states.starter.swift"), "utf8")),
    "DesignCanvasRoutes.swift": debugOnlyStarter(readFileSync(path.join(SKILL, "stubs/ios/routes.starter.swift"), "utf8")),
    "DesignCanvasOptions.swift": registry.text,
    "DesignCanvasSpecimens.swift": specimens.text,
    "App.swift": `import SwiftUI
import UIKit

@main
struct ShopApp: App {
  init() { DesignCanvas.start() } // design-canvas:local
  var body: some Scene { WindowGroup { Summary() } }
}

struct Summary: View {
  var body: some View {
    CanvasSlot("checkout/summary", props: ["total": 42]) { // design-canvas:local
      Text("3 items")
    } // design-canvas:local
  }
}

final class SettingsController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    view.addSubview(CanvasSlotView("settings/header", content: UILabel())) // design-canvas:local
  }
}
`,
  };
  const inputs = Object.entries(files).map(([name, text]) => {
    writeFileSync(path.join(dir, name), text);
    return path.join(dir, name);
  });
  const parts = ["Shop/Parts/PrimaryButton.swift", "Shop/Parts/PillButton.swift"].map((rel) => path.join(root, rel));
  return { inputs: [...inputs, ...parts], optionFile };
}

const compile = (args, mode = ["-swift-version", "6"]) =>
  spawnSync("xcrun", ["--sdk", "iphonesimulator", "swiftc", "-target", "arm64-apple-ios17.0-simulator", ...mode, "-parse-as-library", ...args], { encoding: "utf8", timeout: 600_000 });
/** The language modes an app may build in (as ios-build.test.mjs checks the runtime). */
const MODES = [
  { name: "Swift 5", flags: ["-swift-version", "5"] },
  { name: "Swift 6", flags: ["-swift-version", "6"] },
  { name: "Swift 6, main actor by default", flags: ["-swift-version", "6", "-default-isolation", "MainActor"] },
];

test("Debug and Release, in every language mode: the canvas files, an option registry, a Design System registry and an app's local lines compile in both; Release holds none of the canvas", { skip: NO_XCODE, timeout: 900_000 }, async () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-ios-compile-")));
  made.push(dir);
  const { inputs } = await compiledFiles(dir);
  for (const mode of MODES) {
    const debug = compile(["-typecheck", "-D", "DEBUG", ...inputs], mode.flags);
    assert.equal(debug.status, 0, `Debug, ${mode.name}:\n${debug.stderr}`);
    const release = compile(["-typecheck", ...inputs], mode.flags);
    assert.equal(release.status, 0, `Release, ${mode.name}:\n${release.stderr}`);
  }

  /* The runtime's own object in each configuration: the canvas's types are in Debug and nowhere in Release. */
  const runtime = inputs[0];
  const symbols = (flags, out) => {
    const built = compile(["-c", "-wmo", "-module-name", "Shop", ...flags, runtime, "-o", out]);
    assert.equal(built.status, 0, built.stderr);
    return execFileSync("xcrun", ["nm", "-j", out], { encoding: "utf8" });
  };
  const debugSymbols = symbols(["-D", "DEBUG"], path.join(dir, "debug.o"));
  const releaseSymbols = symbols([], path.join(dir, "release.o"));
  for (const name of ["DesignCanvasNetwork", "DesignCanvasAddress", "DesignCanvasOverlay"]) {
    assert.match(debugSymbols, new RegExp(name.length.toString() + name), `${name} is in a Debug build`);
    assert.doesNotMatch(releaseSymbols, new RegExp(name), `${name} is not in a Release build`);
  }
  assert.doesNotMatch(releaseSymbols, /URLProtocol/, "no network hook in a Release build");
});

test("a compiler message in an option names the option file and its line, through the registry", { skip: NO_XCODE, timeout: 900_000 }, async () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-ios-compile-")));
  made.push(dir);
  const { inputs, optionFile } = await compiledFiles(dir);
  writeFileSync(optionFile, GOOD_OPTION.replace('Line(text: "Your orders")', 'Line(text: "Your orders")\n      MissingPart()'));
  const root = path.dirname(path.dirname(path.dirname(path.dirname(path.dirname(path.dirname(optionFile))))));
  const registry = optionRegistry([{ slug: "checkout", question: "summary", id: "1-compact", key: "checkout/summary/1-compact", file: optionFile }]);
  writeFileSync(inputs[3], registry.text);
  const checked = compile(["-typecheck", "-D", "DEBUG", ...inputs]);
  assert.notEqual(checked.status, 0);
  const options = optionErrors(compileErrors(checked.stderr), path.join(root, "design-canvas"));
  assert.equal(options.length, 1, checked.stderr);
  assert.deepEqual({ ...options[0], message: options[0].message.replace(/'.*'/, "'…'") }, { key: "checkout/summary/1-compact", file: "design-canvas/project/explore/checkout/summary/1-compact.swift", line: 18, column: 7, message: "cannot find '…' in scope" });
});
