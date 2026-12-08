/**
 * snap's rules for a rerun, alone (no tool runs):
 *
 *   - the Design System from the code: built only when asked (`--system-scope`, kept in system-asked.json) or when the project
 *     already has one; a run that asks nothing starts none (`systemWork`)
 *   - the scope: kept the moment a run says it (`announceScope`), so a run stopped before its explorer finished leaves it for the
 *     next; the newer of that and the explorer output's scope is the saved one, and the run's end hands it to the output
 *   - a device exploration: taken again as it is while its options and the files under every page it reached stay the same
 *     (`explorationReuse`, `routeStamps`)
 *   - a retake: a run that ended NOT READY only on frames its capture left failed hands the next plain run exactly those frames
 *     (`failedOnlyRetake`)
 *   - a phone redesign's originals: off when no original build is reachable (`phoneOriginal`)
 *
 *   node --test tool/tests/snap-r26-rules.test.mjs
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import * as snap from "../snap.mjs";
import { snapRunFile } from "../check-canvas.mjs";
import { recordRun } from "../capture-gates.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `snap-r26-${name}-`));
  made.push(dir);
  return dir;
};
const write = (file, text) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof text === "string" ? text : JSON.stringify(text));
};
const ago = (file, seconds) => {
  const at = new Date(Date.now() - seconds * 1000);
  utimesSync(file, at, at);
};

/* ------------------------------------------------------------------ the Design System from the code */

test("the Design System from the code: none started unasked; asked once, or already photographed, it is kept current", () => {
  const canvasDir = path.join(scratch("system"), "design-canvas");
  mkdirSync(path.join(canvasDir, "project"), { recursive: true });
  assert.equal(snap.systemWork({ canvasDir, asked: null, fromCode: true }), "off", "a Next app's run that asks nothing starts no Design System");
  assert.equal(snap.systemWork({ canvasDir, asked: "all", fromCode: true }), "asked");
  snap.rememberSystemAsked(canvasDir, { scope: "all" });
  assert.equal(snap.systemWork({ canvasDir, asked: null, fromCode: true }), "asked", "asked once, later runs keep it current");
  assert.equal(snap.systemWork({ canvasDir, asked: null, fromCode: false }), "off", "only a Design System from the code is kept current unasked");

  const other = path.join(scratch("system-built"), "design-canvas");
  write(path.join(other, "shots", "_system", "manifest.json"), { sets: [{ id: "button" }] });
  assert.equal(snap.systemWork({ canvasDir: other, asked: null, fromCode: true }), "asked", "a Design System the project already has is kept current");
  write(path.join(other, "project", "system-later.txt"), "on hold\n");
  assert.equal(snap.systemWork({ canvasDir: other, asked: "all", fromCode: true }), "hold");
});

/* ------------------------------------------------------------------ the scope, kept when it is said */

test("a scope said at a run's start is kept then: a run stopped before exploring leaves it, newer than the output's", () => {
  const canvasDir = path.join(scratch("scope"), "design-canvas");
  const output = path.join(canvasDir, "generated", "inquiries.json");
  /* A canvas never explored: the announced scope is its saved one. */
  assert.equal(snap.savedScope(canvasDir, "fresh"), null);
  assert.equal(snap.announceScope(canvasDir, "fresh", { routes: "/a", flags: ["--depth", "1"] }), true);
  assert.deepEqual(snap.savedScope(canvasDir, "fresh"), { routes: "/a", flags: ["--depth", "1"] });

  /* A canvas explored within --routes /inquiries; a later run announces --skip and is stopped before its explorer wrote anything. */
  write(output, { pages: ["/inquiries"], flows: [], scope: { routes: "/inquiries", flags: [] } });
  ago(output, 60);
  snap.announceScope(canvasDir, "inquiries", { routes: "/inquiries", flags: ["--skip", "Archive,Help"] });
  assert.deepEqual(snap.savedScope(canvasDir, "inquiries"), { routes: "/inquiries", flags: ["--skip", "Archive,Help"] }, "the scope said last wins over the older output");

  /* The explorer writes its output after the announcement: that output's scope is the newer one. */
  ago(snap.announcedScopeFile(canvasDir, "inquiries"), 30);
  write(output, { pages: ["/inquiries"], flows: [], scope: { routes: "/inquiries", flags: ["--depth", "2"] } });
  assert.deepEqual(snap.savedScope(canvasDir, "inquiries"), { routes: "/inquiries", flags: ["--depth", "2"] });

  /* The run's end writes the scope into the output and the announcement is done with. */
  snap.announceScope(canvasDir, "inquiries", { routes: "/inquiries", flags: ["--skip", "Archive"] });
  assert.equal(snap.keepScope(canvasDir, "inquiries", { routes: "/inquiries", flags: ["--skip", "Archive"] }), true);
  assert.equal(snap.savedScope(canvasDir, "inquiries").flags.join(" "), "--skip Archive");
  assert.equal(existsSync(snap.announcedScopeFile(canvasDir, "inquiries")), false, "the announcement is gone once the output holds the scope");
});

/* ------------------------------------------------------------------ a device exploration taken again */

test("a device exploration is taken again while its options and the files under its pages stay the same", () => {
  const root = scratch("reuse");
  const canvasDir = path.join(root, "design-canvas");
  write(path.join(root, "app", "scan", "page.tsx"), 'import { Bar } from "../bar";\nexport default function Scan() { return <Bar />; }\n');
  write(path.join(root, "app", "bar.tsx"), "export function Bar() { return <b>bar</b>; }\n");
  write(path.join(root, "app", "other", "page.tsx"), "export default function Other() { return null; }\n");
  const explored = { pages: ["/scan"], flows: [{ id: "page-scan", screens: [{ id: "scan", route: "/scan" }, { id: "scan-q", route: "/scan?tab=2" }] }] };
  assert.deepEqual(snap.exploredRoutes(explored), ["/scan"]);
  const stampsOf = (routes) => snap.routeStamps({ root, adapter: null, routes });
  const options = { explorer: "explore-device.mjs", routes: "/scan", flags: ["--depth", "2"], devices: [], settings: "s1" };

  assert.equal(snap.explorationReuse({ canvasDir, slug: "scan", options, stampsOf }).reuse, false, "nothing kept yet");
  assert.equal(snap.keepExplorationStamp({ canvasDir, slug: "scan", options, stamps: stampsOf(["/scan"]), explored }), true);
  const again = snap.explorationReuse({ canvasDir, slug: "scan", options, stampsOf });
  assert.equal(again.reuse, true);
  assert.deepEqual(again.explored, explored, "what the explorer wrote comes back to be written again");
  assert.match(again.line, /^nothing changed under the 1 page\(s\) explored at .*: that exploration is used again, not repeated \(--all explores again\)$/);

  assert.equal(snap.explorationReuse({ canvasDir, slug: "scan", options: { ...options, flags: ["--depth", "3"] }, stampsOf }).reuse, false, "other flags explore again");
  assert.equal(snap.explorationReuse({ canvasDir, slug: "scan", options: { ...options, settings: "s2" }, stampsOf }).reuse, false, "changed settings explore again");

  /* A file another page reaches changes nothing here; one this page reaches does. */
  write(path.join(root, "app", "other", "page.tsx"), "export default function Other() { return 1; }\n");
  assert.equal(snap.explorationReuse({ canvasDir, slug: "scan", options, stampsOf }).reuse, true, "another page's change is not this exploration's");
  write(path.join(root, "app", "bar.tsx"), "export function Bar() { return <i>bar</i>; }\n");
  assert.equal(snap.explorationReuse({ canvasDir, slug: "scan", options, stampsOf }).reuse, false, "a file the explored page reaches changed");

  /* An address no page file draws takes every page file together; an app with no page files is never reused. */
  const none = scratch("reuse-none");
  assert.deepEqual(snap.routeStamps({ root: none, adapter: null, routes: ["/x"] }), { "/x": null });
  snap.keepExplorationStamp({ canvasDir: path.join(none, "design-canvas"), slug: "x", options, stamps: { "/x": null }, explored });
  assert.equal(snap.explorationReuse({ canvasDir: path.join(none, "design-canvas"), slug: "x", options, stampsOf: () => ({ "/x": null }) }).reuse, false);
  assert.match(snap.routeStamps({ root, adapter: null, routes: ["/rewritten"] })["/rewritten"], /^app-/);
});

/* ------------------------------------------------------------------ a retake of failed frames */

test("a run that ended NOT READY only on failed frames hands the next plain run exactly those frames", () => {
  const canvasDir = path.join(scratch("retake"), "design-canvas");
  const record = (slug, fields) => write(snapRunFile(canvasDir, slug), { at: "2026-12-03T10:00:00.000Z", runReady: false, ...fields });
  record("gemstudio", { ready: false, line: "FAIL (1): failed frame 1" });
  recordRun(canvasDir, "gemstudio", { captured: ["a", "b"], failed: ["b"] });
  assert.deepEqual([...snap.failedOnlyRetake({ canvasDir, slugs: ["gemstudio"] })], [["gemstudio", ["b"]]]);
  assert.equal(
    snap.retakeLine(snap.failedOnlyRetake({ canvasDir, slugs: ["gemstudio"] })),
    "the last run ended NOT READY only on 1 failed frame(s) (gemstudio: b): this run retakes exactly those, with any frame changed since its picture, and checks again, without exploring (--all runs everything)",
  );

  /* The capture's exit named first: the check's own verdict decides. */
  record("web", { ready: false, line: "its capture failed (exit 1)", check: "FAIL (2): failed frame 2" });
  recordRun(canvasDir, "web", { captured: ["x"], failed: ["y", "z"] });
  record("done", { ready: true, line: "PASS" });
  assert.deepEqual([...snap.failedOnlyRetake({ canvasDir, slugs: ["web", "done"] })], [["web", ["y", "z"]]], "a ready canvas is left as it is");

  /* Anything else is a whole run. */
  record("mixed", { ready: false, line: "FAIL (3): failed frame 1, missing state 1, open 1" });
  recordRun(canvasDir, "mixed", { captured: [], failed: ["m"] });
  assert.equal(snap.failedOnlyRetake({ canvasDir, slugs: ["gemstudio", "mixed"] }), null, "another kind of failure");
  record("stopped", { ready: null, pid: 1 });
  assert.equal(snap.failedOnlyRetake({ canvasDir, slugs: ["stopped"] }), null, "a run that never reached its verdict");
  record("crashed", { ready: false, line: "its capture failed (exit 1)" });
  assert.equal(snap.failedOnlyRetake({ canvasDir, slugs: ["crashed"] }), null, "a capture that failed with no check verdict");
  record("none-owed", { ready: false, line: "FAIL (1): failed frame 1" });
  assert.equal(snap.failedOnlyRetake({ canvasDir, slugs: ["none-owed"] }), null, "no failed frame on record to retake");
  assert.equal(snap.failedOnlyRetake({ canvasDir, slugs: ["done"] }), null, "nothing failed");
  assert.equal(snap.failedOnlyRetake({ canvasDir, slugs: ["never"] }), null, "never run");
});

test("a record keeps the check's own verdict beside a line that names the capture first", () => {
  const canvasDir = path.join(scratch("record"), "design-canvas");
  snap.recordSnapRun(canvasDir, "web", { ready: false, line: "its capture failed (exit 1)", check: "FAIL (1): failed frame 1" });
  const kept = JSON.parse(readFileSync(snapRunFile(canvasDir, "web"), "utf8"));
  assert.equal(kept.check, "FAIL (1): failed frame 1");
  snap.recordSnapRun(canvasDir, "plain", { ready: true, line: "PASS" });
  assert.equal(JSON.parse(readFileSync(snapRunFile(canvasDir, "plain"), "utf8")).check, undefined);
});

/* ------------------------------------------------------------------ a phone redesign's originals */

test("a phone redesign's originals: reachable only through a named original build that answers", async () => {
  const root = scratch("original");
  const answersNot = async () => false;
  const answers = async () => true;
  assert.equal((await snap.phoneOriginal({}, { answers })).reachable, false);
  assert.match((await snap.phoneOriginal({}, { answers })).why, /^no original build of this phone app is reachable \(design-canvas\/settings\.json "apps" names none\)$/);
  const settings = { phoneApps: { original: { worktree: root, simulator: { bundleId: "a.b", driver: "rn-probe", metroPort: 8113 } } } };
  assert.equal((await snap.phoneOriginal(settings, { answers: answersNot })).reachable, false, "its Metro does not answer");
  assert.match((await snap.phoneOriginal(settings, { answers: answersNot })).why, /"original" in design-canvas\/settings\.json "apps"/);
  assert.equal((await snap.phoneOriginal(settings, { answers })).reachable, true);
  const gone = { phoneApps: { original: { worktree: path.join(root, "missing"), simulator: { bundleId: "a.b", driver: "rn-probe" } } } };
  assert.equal((await snap.phoneOriginal(gone, { answers })).reachable, false, "its folder is missing");
  assert.equal((await snap.phoneOriginal({ phoneApps: { original: { worktree: root } } }, { answers })).reachable, false, "a folder with nothing to reach it by");
});
