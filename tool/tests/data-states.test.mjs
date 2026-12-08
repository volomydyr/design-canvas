/**
 * The explorer's own data states (`data-states.mjs`): which frames are one, which of them are dropped for showing nothing of their
 * own (their page's picture, another data state's picture, or none of their words), what the record keeps, and when the explorer
 * makes one again. No browser.
 *
 *   node --test tool/tests/data-states.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { routeTable } from "../explore-pages.mjs";
import {
  allDropped,
  dataStateDiversion,
  dataStateOf,
  dropDataStates,
  droppedLine,
  droppedNow,
  explorerScreens,
  forgetReturned,
  generatedDataStates,
  pageAtRest,
  pageFilesStamp,
  readDropped,
  sameLookDrops,
} from "../data-states.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "data-states-"));
  made.push(dir);
  return dir;
};

const page = { id: "pixels-5", label: "Pixel", note: "The page at /pixels/5", route: "/pixels/5", steps: [], expect: ["Visitors"] };
const failed = { id: "pixels-5-failed-world", label: "Pixel Failed", note: "When its data fails to load", route: "/pixels/5", steps: [], network: [{ fail: "/world.json" }], expect: ["Visitors"] };
const loading = { id: "pixels-5-loading-pixels", label: "Pixel Loading", note: "While its data is still loading", route: "/pixels/5", steps: [], network: [{ hold: "/api/pixels" }], expect: ["Pixel"] };
const empty = { id: "pixels-5-empty-pixels", label: "Pixel Empty", dataState: "empty", note: "When its data comes back with nothing in it", route: "/pixels/5", steps: [], network: [{ answer: "/api/pixels", data: { data: [] } }], expect: ["No pixels"] };
/* Written by hand, with the explorer's very note and a rule: never one of the explorer's data states. */
const hand = { id: "pixels-5-offline", label: "Offline", note: "When its data fails to load", route: "/pixels/5", steps: [], network: [{ fail: "/api/pixels" }], expect: ["Offline"] };

function project(screens = [page, failed, loading, empty]) {
  const root = scratch();
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
  const output = { generatedAt: "2026-12-01T00:00:00.000Z", pages: ["/pixels/5"], kinds: [{ id: "Pixel", whatBelongs: "Pixel" }], flows: [{ id: "page-pixel", title: "Pixel", screens: screens.map((one) => ({ ...one, kind: "Pixel" })), edges: screens.slice(1).map((one) => ({ from: page.id, to: one.id, label: "When" })) }] };
  writeFileSync(path.join(canvasDir, "generated", "pixel.json"), JSON.stringify(output));
  return { root, canvasDir };
}

test("a data state is the explorer's frame with one rule and its mark, or the note its kind always had; one written by hand never is", () => {
  assert.deepEqual(dataStateOf(failed), { word: "failed", rule: "fail /world.json" });
  assert.deepEqual(dataStateOf(loading), { word: "loading", rule: "hold /api/pixels" });
  assert.deepEqual(dataStateOf(empty), { word: "empty", rule: "answer /api/pixels" });
  assert.equal(dataStateOf(page), null, "the page at rest has no rule");
  assert.equal(dataStateOf({ ...failed, network: [{ fail: "/a" }, { fail: "/b" }] }), null, "two rules are a frame written on purpose");
  assert.equal(dataStateOf({ ...failed, note: "The page offline" }), null, "a frame without the mark or the note is not one");

  const { canvasDir } = project();
  const states = generatedDataStates([page, failed, loading, empty, hand], explorerScreens(canvasDir, "pixel"));
  assert.deepEqual([...states.keys()], [failed.id, loading.id, empty.id], "the frame written by hand is not in the explorer's output, so it is not one");
  assert.equal(pageAtRest(failed, [page, failed, loading]).id, page.id);
  assert.equal(pageAtRest({ ...failed, device: "phone" }, [page, failed]), null, "another device's frame is not its page");
});

test("frames with one picture: a data state that looks like its page is dropped for the page, of look-alike data states the first stays", () => {
  const states = new Map([failed, loading, empty].map((one) => [one.id, dataStateOf(one)]));
  const screens = [page, failed, loading, empty, hand];
  const order = screens.map((one) => one.id);

  const withPage = sameLookDrops([[failed.id, page.id]], states, { order, screens });
  assert.deepEqual(withPage.groups, [], "nothing is left to fail");
  assert.deepEqual(withPage.drops, [{ id: failed.id, why: `the page shows the same when its data fails to load as at rest (${page.id}), so its failed state is the page itself` }]);

  const twoData = sameLookDrops([[empty.id, loading.id]], states, { order, screens });
  assert.deepEqual(twoData.drops.map((one) => one.id), [empty.id], "the first in the canvas's order stays");
  assert.match(twoData.drops[0].why, new RegExp(`its picture is the same as ${loading.id}'s, so the two are one state and ${loading.id} stays`));
  assert.deepEqual(twoData.groups, []);

  /* A frame written by hand that looks like the page is still the check's failure: it stays in the group. */
  const mixed = sameLookDrops([[page.id, hand.id, failed.id]], states, { order, screens });
  assert.deepEqual(mixed.drops.map((one) => one.id), [failed.id]);
  assert.deepEqual(mixed.groups, [[page.id, hand.id]]);
  assert.deepEqual(sameLookDrops([[page.id, hand.id]], states, { order, screens }).groups, [[page.id, hand.id]]);
});

test("a failure line about a data state's words becomes its drop; any other line, and every line about a frame written by hand, stays", () => {
  const states = new Map([failed, loading].map((one) => [one.id, dataStateOf(one)]));
  const words = dataStateDiversion("failed frame", `${loading.id}: captured a page that does not have "Select website" (the rules answered hold /api/pixels x1)`, states);
  assert.deepEqual(words, { id: loading.id, why: 'the page does not show the words the explorer read while its data is loading ("Select website" never showed), so it has no loading state of its own to show' });
  assert.equal(dataStateDiversion("failed frame", `${loading.id}: the captured page does not contain "Pixel"`, states).id, loading.id);
  assert.match(
    dataStateDiversion("open", `${failed.id}: its Open destination has "Something went wrong." below the first screen of a first-screen picture on the served app, so it is not what the viewer sees`, states).why,
    /does not show what the explorer read when its data fails to load on the served app/,
  );
  assert.equal(dataStateDiversion("open", `${failed.id}: its Open destination did not load: net::ERR_ABORTED`, states), null, "a visit that failed proves nothing either way");
  assert.equal(dataStateDiversion("failed frame", `${failed.id}: two captures came out different, so the page was still moving`, states), null);
  assert.equal(dataStateDiversion("missing state", `${failed.id}: declared and never captured, so the state it stands for has no picture`, states), null);
  assert.equal(dataStateDiversion("failed frame", `${hand.id}: the captured page does not contain "Offline"`, states), null, "a frame written by hand keeps its failure");
});

test("a dropped data state leaves the explorer's output with its arrow, is recorded with its page's files, and comes back only when they change", () => {
  const { canvasDir } = project();
  const explored = explorerScreens(canvasDir, "pixel");
  const dropped = dropDataStates({
    canvasDir,
    slug: "pixel",
    drops: [{ id: failed.id, why: "same" }, { id: hand.id, why: "not the explorer's" }, { id: failed.id, why: "twice" }],
    explored,
    stampOf: (route) => (route === "/pixels/5" ? "stamp-1" : null),
    now: new Date("2026-12-01T05:00:00.000Z"),
  });
  assert.deepEqual(dropped, [{ id: failed.id, why: "twice" }], "only the explorer's frames, each once");
  assert.equal(droppedLine(dropped[0]), `${failed.id} dropped, a data state the explorer made: twice; it is not made again while the page's files stay as they are`);

  const output = JSON.parse(readFileSync(path.join(canvasDir, "generated", "pixel.json"), "utf8"));
  assert.deepEqual(output.flows[0].screens.map((one) => one.id), [page.id, loading.id, empty.id]);
  assert.ok(!output.flows[0].edges.some((one) => one.to === failed.id), "its arrow goes with it");

  const record = readDropped(canvasDir, "pixel");
  assert.deepEqual(record, [{ id: failed.id, route: "/pixels/5", device: "desktop", rule: "fail /world.json", word: "failed", why: "twice", stamp: "stamp-1", at: "2026-12-01T05:00:00.000Z" }]);
  assert.deepEqual(allDropped(canvasDir), record, "the explorer reads every canvas's record");

  /* The explorer leaves it out while the page's files are as they were, by what it is, whatever id it would get. */
  assert.equal(droppedNow(record, { route: "/pixels/5", device: "desktop", rule: "fail /world.json", stamp: "stamp-1" }), true);
  assert.equal(droppedNow(record, { route: "/pixels/5", device: "desktop", rule: "fail /world.json", stamp: "stamp-2" }), false, "the page's files changed: tried again");
  assert.equal(droppedNow(record, { route: "/pixels/5", device: "phone", rule: "fail /world.json", stamp: "stamp-1" }), false);
  assert.equal(droppedNow(record, { route: "/pixels/5", device: "desktop", rule: "hold /world.json", stamp: "stamp-1" }), false, "another kind of the same read is its own state");
  assert.equal(droppedNow(record, { route: "/pixels/5", device: "desktop", rule: "fail /world.json", stamp: null }), false, "a page with no files known is tried again");

  /* Made again (its page's files changed), it is judged afresh: the capture forgets the old drop. */
  assert.deepEqual(forgetReturned(canvasDir, "pixel", new Set([page.id, loading.id])), record);
  assert.deepEqual(forgetReturned(canvasDir, "pixel", new Set([page.id, failed.id])), []);
  assert.deepEqual(readDropped(canvasDir, "pixel"), []);
});

test("the page's files' stamp is every file its page reaches, and changes when one of them does", () => {
  const root = scratch();
  mkdirSync(path.join(root, "app", "report"), { recursive: true });
  mkdirSync(path.join(root, "components"), { recursive: true });
  writeFileSync(path.join(root, "app", "report", "page.tsx"), 'import { Map } from "../../components/map";\nexport default function Page() { return <Map />; }\n');
  writeFileSync(path.join(root, "components", "map.tsx"), "export function Map() { return <p>World</p>; }\n");
  const table = routeTable(root, {});
  const before = pageFilesStamp(root, table, "/report");
  assert.match(before, /^[0-9a-f]{16}$/);
  assert.equal(pageFilesStamp(root, table, "/report"), before);
  assert.equal(pageFilesStamp(root, table, "/nowhere"), null);
  writeFileSync(path.join(root, "components", "map.tsx"), "export function Map() { return <p>World, empty</p>; }\n");
  assert.notEqual(pageFilesStamp(root, table, "/report"), before, "a file the page imports changed");
});
