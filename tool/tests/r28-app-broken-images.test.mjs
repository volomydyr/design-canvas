/**
 * An image the app really shows broken, and a page that can never load here, never hold a run back (check-canvas.mjs, snap.mjs).
 *
 *   node --test tool/tests/r28-app-broken-images.test.mjs
 *
 * What these tests prove:
 *   - An image whose host answered with an empty answer or with something that is not a picture fails no frame, declared or not,
 *     and is said once per host, naming its frames; the failed-frame rule passes over it.
 *   - An image the read guard cut, one that timed out, one that failed with no answer, one with no answer on record, and a hole
 *     with no address all still fail the frame as before.
 *   - The run's store of answers decides it: an empty answer kept there passes the frame, a cut one fails it.
 *   - A page the explorer could not open stays on the judgment list and is not in the verdict: captures and checks that pass are READY.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { appBrokenImages, appBrokenNotes, brokenImageProblems, failedFrameProblems } from "../check-canvas.mjs";
import { imageFault } from "../network.mjs";
import { snapVerdict } from "../snap.mjs";
import { explorerPages } from "../unopened-pages.mjs";

const ICON = "https://icons.example.invalid/ip3/www.example.com.ico";
const ICON2 = "https://icons.example.invalid/ip3/blog.example.com.ico";
const HTML = "https://pics.example.invalid/avatar/7";
const SLOW = "https://slow.example.invalid/banner.png";
const DEAD = "https://dead.example.invalid/a.png";
const FAULTS = {
  [ICON]: imageFault({ status: 200, contentType: "text/plain;charset=US-ASCII", bytes: 0 }),
  [ICON2]: imageFault({ status: 200, contentType: "text/plain;charset=US-ASCII", bytes: 0 }),
  [HTML]: imageFault({ status: 200, contentType: "text/html", bytes: 900 }),
  [SLOW]: imageFault({ failed: "timedout" }),
  [DEAD]: imageFault({ failed: "net::ERR_NAME_NOT_RESOLVED" }),
};
const faultOf = (url) => FAULTS[url] ?? null;
const shot = (id, sources, empty = sources.length) => ({ screenId: id, file: `${id}.webp`, url: `/${id}`, stable: true, claims: [], images: { shown: empty + 1, empty, broken: empty, sources } });

test("an image its host answered with nothing drawable fails no frame, and is said once per host", () => {
  assert.deepEqual(brokenImageProblems({ id: "events" }, shot("events", [ICON]), { faultOf }), []);
  assert.deepEqual(brokenImageProblems({ id: "people" }, shot("people", [HTML]), { faultOf }), [], "an answer that is not a picture");
  assert.deepEqual(brokenImageProblems({ id: "both" }, shot("both", [ICON, HTML]), { faultOf }), []);
  assert.deepEqual(brokenImageProblems({ id: "listed", brokenImages: ["cdn.other.test"] }, shot("listed", [ICON]), { faultOf }), [], "a list need not name it");
  assert.deepEqual(appBrokenImages(shot("x", [ICON, SLOW]), faultOf).map((one) => one.source), [ICON]);

  const screens = ["events", "events-filter", "events-activity", "people", "declared"].map((id) => ({ id }));
  screens[4].brokenImages = true;
  const shots = [shot("events", [ICON]), shot("events-filter", [ICON]), shot("events-activity", [ICON, ICON2]), shot("people", [HTML]), shot("declared", [ICON])];
  const notes = appBrokenNotes({ screens, shots, faultOf });
  assert.equal(notes.length, 2, notes.join("\n"));
  assert.equal(
    notes[0],
    `the app shows 2 image(s) from icons.example.invalid broken (${ICON2}, ${ICON}): its host answered with an empty answer (200, text/plain), so 3 frame(s) show them as the app does, and nothing fails for it (events, events-activity, events-filter)`,
  );
  assert.match(notes[1], /^the app shows 1 image\(s\) from pics\.example\.invalid broken .*an answer that is not a picture \(200, text\/html\).*\(people\)$/);
});

test("an image cut, timed out, failed with no answer, unknown or unnamed still fails the frame", () => {
  assert.match(brokenImageProblems({ id: "hero" }, shot("hero", [SLOW]), { faultOf })[0], /^hero: 1 image\(s\) on screen never loaded .*the read guard stopped waiting for its host/);
  assert.match(brokenImageProblems({ id: "gone" }, shot("gone", [DEAD]), { faultOf })[0], /^gone: 1 image\(s\) on screen never loaded .*no picture \(net::ERR_NAME_NOT_RESOLVED\).*declare brokenImages/);
  assert.match(brokenImageProblems({ id: "other" }, shot("other", ["https://nowhere.example.invalid/a.png"]), { faultOf })[0], /let the image load/);
  /* One image the app shows broken beside one the guard cut: the frame fails, and the advice is about the cut one. */
  const mixed = brokenImageProblems({ id: "mixed" }, shot("mixed", [ICON, SLOW]), { faultOf });
  assert.equal(mixed.length, 1);
  assert.match(mixed[0], /^mixed: 2 image\(s\) on screen never loaded .*the read guard stopped waiting/);
  /* Two holes and one address: the other hole is unexplained. */
  assert.match(brokenImageProblems({ id: "unnamed" }, shot("unnamed", [ICON], 2), { faultOf })[0], /^unnamed: 2 image\(s\) on screen never loaded/);
  assert.match(brokenImageProblems({ id: "listed", brokenImages: ["icons.example.invalid"] }, shot("listed", [ICON, SLOW]), { faultOf })[0], /brokenImages does not name: https:\/\/slow\.example\.invalid\/banner\.png$/);
  assert.deepEqual(appBrokenNotes({ screens: [{ id: "hero" }], shots: [shot("hero", [SLOW])], faultOf }), []);
});

const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** Answers kept in a run's store as outside-reads.mjs writes them. */
function seedStore(dir, run, answers) {
  mkdirSync(path.join(dir, run), { recursive: true });
  for (const [url, answer] of Object.entries(answers)) {
    const key = `GET ${url}`;
    writeFileSync(path.join(dir, run, `${createHash("sha256").update(key).digest("hex").slice(0, 32)}.json`), JSON.stringify({ key, at: new Date().toISOString(), answer }));
  }
}

test("the run's store decides: an empty answer passes the frame, a cut one fails it", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "r28-store-"));
  made.push(dir);
  seedStore(dir, "r28-run", { [ICON]: { status: 200, headers: { "content-type": "text/plain;charset=US-ASCII" }, body: "" }, [SLOW]: { failed: "timedout" } });
  const was = { dir: process.env.CANVAS_OUTSIDE_DIR, run: process.env.CANVAS_OUTSIDE_RUN };
  process.env.CANVAS_OUTSIDE_DIR = dir;
  process.env.CANVAS_OUTSIDE_RUN = "r28-run";
  try {
    const screens = [{ id: "events", url: "/events" }, { id: "hero", url: "/hero" }];
    const shots = [{ ...shot("events", [ICON]), url: "/events" }, { ...shot("hero", [SLOW]), url: "/hero" }];
    const problems = failedFrameProblems({ screens, shots, exists: () => true });
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.match(problems[0], /^hero: /);
    assert.equal(appBrokenNotes({ screens, shots }).length, 1);
  } finally {
    for (const [name, value] of [["CANVAS_OUTSIDE_DIR", was.dir], ["CANVAS_OUTSIDE_RUN", was.run]]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("a page that can never load here is on the judgment list, never in the verdict", () => {
  const output = "ok   /websites   2 state(s), 1 press(es)\nFAIL /sso   0 state(s), 0 press(es): it never finished loading in 60s (it shows no words)";
  assert.deepEqual(explorerPages(output).failed, [{ route: "/sso", why: "it never finished loading in 60s (it shows no words)" }]);
  const passed = { status: 0, output: "PASS" };
  assert.deepEqual(snapVerdict({ results: [{ slug: "websites", capture: passed, check: passed }] }), { ready: true, line: "READY FOR REVIEW (check: PASS)" });
});
