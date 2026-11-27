/**
 * Faults that cost whole rounds of time in real explorations (explore-map.mjs, option-lint.mjs, explore-look.mjs, stack.mjs,
 * ios/build.mjs, explore-brief.mjs).
 *
 *   node --test tool/tests/round-times.test.mjs
 *
 * What these tests prove:
 *   - An app on a device gets no web body claim on its Today frame; a web page still does.
 *   - A page named like its canvas (canvas "records", page "records") never gives the reference flow the id of its Today frame.
 *   - The same Xcode project named relative to the root or in full is no reason to build again.
 *   - A package.json that names no UI framework beside an Xcode project at the root is an iPhone app; one with an Xcode project
 *     only in a subfolder stays a web project.
 *   - A page designed from nothing gets a local route under its parent's route before any option is built, and the option route
 *     under it; an address with no parent route is still refused; other directions' routes are kept when asked.
 *   - A direction's page addresses are read from its option files, and the new pages among them from the map.
 *   - The card tells an iPhone app's session how to photograph today's screens on the simulator.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { cardText } from "../explore-brief.mjs";
import { directionPages } from "../explore-look.mjs";
import { roundFrames, todayFrame } from "../explore-map.mjs";
import { staleWhy } from "../ios/build.mjs";
import { optionPages } from "../option-lint.mjs";
import { platformOf } from "../stack.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = () => mkdtempSync(path.join(process.env.DESIGN_CANVAS_TEST_WORK ?? tmpdir(), "round-times-"));
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};

test("an app on a device has no web body claim on its Today frame", () => {
  assert.deepEqual(todayFrame({ route: "/records" }, { native: true }), { route: "/records" });
  assert.equal(todayFrame({ route: "/records" }).expectSelector, "body", "a web page proves itself by its body");
  assert.deepEqual(todayFrame({ route: "/records", expect: ["Records"] }, { native: true }), { route: "/records", expect: ["Records"] });
});

test("a page named like its canvas never gives the reference flow the id of its Today frame", () => {
  const question = {
    id: "records",
    surface: "Records",
    title: "Records",
    note: "n",
    options: 1,
    today: { route: "/records" },
    reuse: [],
    states: [{ id: "default", label: "All", source: "a.swift:1" }],
  };
  const options = [{ question: "records", id: "1-list", file: "1-list.swift", fields: { label: "Records by month", note: "n" }, states: ["default"] }];
  const same = roundFrames({ slug: "records", map: { questions: [question] }, built: [question], options, native: true, capabilities: { slot: false, page: true } });
  assert.deepEqual(same.reference.screens.map((one) => one.id), ["records-today"]);
  assert.notEqual(same.reference.id, "records-today");
  const other = roundFrames({ slug: "main", map: { questions: [question] }, built: [question], options, native: true, capabilities: { slot: false, page: true } });
  assert.equal(other.reference.id, "main-today", "an id that clashes with nothing stays as it was");
});

test("the same Xcode project named relative or in full is no reason to build again", () => {
  const root = "/work/shop";
  const stamp = { xcode: "27B52", scheme: "Shop", container: "Shop.xcodeproj", sources: { digest: "d", newest: 5 } };
  const sources = { digest: "d", newest: 5, newestFile: "a.swift" };
  const xcode = { project: "/work/shop/Shop.xcodeproj", scheme: "Shop" };
  assert.equal(staleWhy({ stamp, sources, xcode, xcodeVersion: "27B52", root }), null);
  assert.match(staleWhy({ stamp, sources, xcode: { ...xcode, project: "/work/shop/Other.xcodeproj" }, xcodeVersion: "27B52", root }), /the project changed/);
});

test("a package.json that names no UI framework beside an Xcode project at the root is an iPhone app", () => {
  const root = scratch();
  write(root, "package.json", JSON.stringify({ name: "backend", dependencies: { convex: "1.0.0" } }));
  mkdirSync(path.join(root, "Shop.xcodeproj"));
  assert.equal(platformOf(root).platform, "ios");
  const web = scratch();
  write(web, "package.json", JSON.stringify({ name: "site", dependencies: {} }));
  write(web, "index.html", "<html></html>");
  mkdirSync(path.join(web, "ios", "App.xcodeproj"), { recursive: true });
  assert.equal(platformOf(web).platform, "web", "an Xcode project only in a subfolder leaves the web project as it is");
});

test("a page designed from nothing gets a local route under its parent's route, then the option route under it", () => {
  const root = scratch();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "src/app/(main)/websites/[websiteId]/page.tsx", "export default function Page() { return null; }\n");
  write(root, "src/app/(main)/websites/[websiteId]/realtime/page.tsx", "export default function Page() { return null; }\n");
  const address = "/websites/abc/alerts";
  assert.match(optionPages({ root, canvasDir, skillDir: SKILL, addresses: [address] }).problems.join("\n"), /no App Router page draws/, "not a new page: refused as before");
  assert.deepEqual(optionPages({ root, canvasDir, skillDir: SKILL, addresses: [address], newPages: [address] }).problems, []);
  const stub = path.join(root, "src/app/(main)/websites/[websiteId]/alerts/page.tsx");
  assert.ok(existsSync(stub), "the new page's route");
  assert.match(readFileSync(stub, "utf8"), /^\/\/ design-canvas:local begin[\s\S]*\/\/ design-canvas:local end\n$/, "every line of it is local");
  assert.ok(existsSync(path.join(root, "src/app/(main)/websites/[websiteId]/alerts/design-canvas/explore/[slug]/[question]/[option]/page.tsx")), "and the option route under it");
  assert.match(optionPages({ root, canvasDir, skillDir: SKILL, addresses: ["/nowhere/x/y"], newPages: ["/nowhere/x/y"], keep: true }).problems.join("\n"), /no App Router page draws \/nowhere\/x\/y/);
  /* A look run of another direction keeps this route. */
  optionPages({ root, canvasDir, skillDir: SKILL, addresses: ["/websites/abc/realtime"], keep: true });
  assert.ok(existsSync(path.join(root, "src/app/(main)/websites/[websiteId]/alerts/design-canvas/explore/[slug]/[question]/[option]/page.tsx")), "kept");
});

test("a direction's page addresses come from its option files, the new ones from the map", () => {
  const root = scratch();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/alerts/map.json", JSON.stringify({ questions: [{ id: "alerts", today: null }, { id: "realtime", today: { route: "/websites/abc/realtime?x=1" } }] }));
  write(root, "design-canvas/project/explore/alerts/alerts/1-table.tsx", "export const page = '/websites/abc/alerts';\n");
  write(root, "design-canvas/project/explore/alerts/realtime/1-table.tsx", "export const page = true;\n");
  write(root, "design-canvas/project/explore/alerts/alerts/2-cards.tsx", "export const page = '/websites/abc/other';\n");
  assert.deepEqual(directionPages({ canvasDir, slug: "alerts", id: "1-table" }), { addresses: ["/websites/abc/alerts", "/websites/abc/realtime"], newPages: ["/websites/abc/alerts"] });
});

test("the card tells an iPhone app's session how to photograph today's screens", () => {
  const ios = cardText({ slug: "records", stack: { platform: "ios", stack: null }, floor: 1, tool: (name) => `node /skill/tool/${name}` });
  assert.match(ios, /node \/skill\/tool\/ios\/shoot\.mjs --route <the screen's address>/);
  assert.match(ios, /Read the code; write PRODUCT\.md/, "the rest of the step is kept");
  const web = cardText({ slug: "main", stack: { platform: "web", stack: { kind: "next" } }, floor: 1, tool: (name) => `node /skill/tool/${name}` });
  assert.match(web, /craft-check\.mjs --url/);
  assert.doesNotMatch(web, /ios\/shoot\.mjs/);
});
