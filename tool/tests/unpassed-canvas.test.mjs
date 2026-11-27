/**
 * A canvas reaches a person's page only from a passed round (tool/passed-state.mjs, `passedReader`): a canvas a run declared and
 * did not finish (declared, explored, never photographed, its run cut or ended NOT READY) is left out of the list until a round of
 * it passes; a canvas that passed keeps its last passed screen list and pictures while frames are added to it; a run stopped at
 * any point leaves the list as it was. A canvas that never passed and is already finished, photographed work is adopted once. A pass then takes the home page covers of exactly the canvases whose screens changed, and
 * none for a canvas that never passed. No browser.
 *
 * Run: node --test tool/tests/unpassed-canvas.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { adoptUnpassed, passedReader, passRound, readPassed, recordPassed, runUnderWay, settleBeforeRun } from "../passed-state.mjs";
import { sampleRound, SLUG } from "./whole-round-fixture.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const folder = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "unpassed-canvas-")));
  made.push(dir);
  return path.join(dir, "design-canvas");
};
const put = (canvasDir, rel, text) => {
  const file = path.join(canvasDir, ...rel.split("/"));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const screen = (id) => ({ id, label: id, note: `The ${id} page`, route: `/${id}`, kind: "Pages" });
const canvasOf = (title, ids) => ({ title, flows: [{ id: "pages", title: "Pages", screens: ids.map(screen) }] });
const manifestOf = (ids) => JSON.stringify({ shots: ids.map((id) => ({ screenId: id, hash: `h-${id}` })) });
/* The explorer's output of a whole-product run: many frames, written before any of them is photographed. */
const EXPLORED = Array.from({ length: 78 }, (_, at) => `state-${at}`);

test("a canvas a run declared and never photographed is not listed; it appears once a round of it passes", () => {
  const canvasDir = folder();
  put(canvasDir, "shots/settings/manifest.json", manifestOf(["profile"]));
  recordPassed(canvasDir, "settings", { declaration: canvasOf("Settings", ["profile"]) });
  /* The run declared `product` and wrote its explorer output; it was then cut, or ended NOT READY: no manifest, no pass. */
  put(canvasDir, "generated/product.json", JSON.stringify({ generatedAt: "2026-11-26T15:20:27.420Z", flows: [] }));
  const live = { settings: canvasOf("Settings", ["profile"]), product: canvasOf("Product", EXPLORED) };
  const reader = passedReader(canvasDir);
  assert.deepEqual(Object.keys(reader.canvases(live)), ["settings"], "no list, dropdown or home card for the unpassed canvas");
  assert.equal(reader.state("product"), null, "and it is not adopted");
  /* Its run is under way (snap marks it unfinished) while pictures already land: still not listed. */
  put(canvasDir, "generated/product.snap.json", JSON.stringify({ ready: null, pid: 1 }));
  put(canvasDir, "shots/product/manifest.json", manifestOf(EXPLORED.slice(0, 10)));
  assert.deepEqual(Object.keys(reader.canvases(live)), ["settings"], "a run in progress");
  /* The run ends NOT READY: still not listed. */
  put(canvasDir, "generated/product.snap.json", JSON.stringify({ ready: false, line: "NOT READY" }));
  assert.deepEqual(Object.keys(reader.canvases(live)), ["settings"], "a run that ended NOT READY");
  /* A round (round.mjs) left open: still not listed. */
  put(canvasDir, "generated/product.snap.json", JSON.stringify({ ready: true }));
  put(canvasDir, "rounds/product/20261126-172000/open", "x");
  assert.deepEqual(Object.keys(reader.canvases(live)), ["settings"], "a round that did not pass");
  /* The round passes: the canvas is listed, with the screen list and the pictures of that round. */
  rmSync(path.join(canvasDir, "rounds", "product", "20261126-172000", "open"));
  put(canvasDir, "shots/product/manifest.json", manifestOf(EXPLORED));
  recordPassed(canvasDir, "product", { declaration: live.product });
  assert.deepEqual(Object.keys(reader.canvases(live)), ["settings", "product"]);
  assert.equal(reader.pictured("product").size, EXPLORED.length, "every listed frame has its picture");
});

test("a canvas that never passed and whose files are finished, photographed work is adopted once, then held like any passed canvas", () => {
  const canvasDir = folder();
  put(canvasDir, "shots/team/manifest.json", manifestOf(["team"]));
  put(canvasDir, "shots/team/team.webp", "finished picture");
  put(canvasDir, "generated/team.snap.json", JSON.stringify({ ready: true }));
  put(canvasDir, "rounds/team/last-run.json", JSON.stringify({ failed: [], why: {} }));
  const live = { team: canvasOf("Team", ["team"]) };
  const reader = passedReader(canvasDir);
  assert.deepEqual(reader.canvases(live), live, "listed as it was");
  const adopted = reader.state("team");
  assert.ok(adopted, "recorded as passed the first time the server sees it");
  assert.deepEqual(adopted.declaration, live.team);
  /* A later run starts on it, adds frames, rewrites its picture, a capture fails, and it is cut: the adopted state stays. */
  const grown = canvasOf("Team", ["team", "invite"]);
  put(canvasDir, "generated/team.snap.json", JSON.stringify({ ready: null, pid: 1 }));
  put(canvasDir, "rounds/team/last-run.json", JSON.stringify({ failed: ["team"], why: {} }));
  put(canvasDir, "shots/team/team.webp", "half-written run's picture");
  assert.deepEqual(reader.canvases({ team: grown }), live, "never disappears during a later run");
  assert.equal(readFileSync(reader.resolve(path.join(canvasDir, "shots", "team", "team.webp")), "utf8"), "finished picture");
  assert.equal(reader.state("team").at, adopted.at, "adopted once");
  /* A canvas that does not meet the conditions is not adopted: a failed capture, or no picture at all. */
  put(canvasDir, "shots/board/manifest.json", manifestOf(["board"]));
  put(canvasDir, "generated/board.snap.json", JSON.stringify({ ready: true }));
  put(canvasDir, "rounds/board/last-run.json", JSON.stringify({ failed: ["board"], why: {} }));
  assert.deepEqual(adoptUnpassed(canvasDir, { board: canvasOf("Board", ["board"]), empty: canvasOf("Empty", ["empty"]) }), []);
  assert.deepEqual(Object.keys(reader.canvases({ team: grown, board: canvasOf("Board", ["board"]), empty: canvasOf("Empty", ["empty"]) })), ["team"]);
});

test("a pass adopts the project's other finished canvases it sees, and never one a run left unfinished", async () => {
  const canvasDir = folder();
  put(canvasDir, "shots/settings/manifest.json", manifestOf(["profile"]));
  put(canvasDir, "shots/team/manifest.json", manifestOf(["team"]));
  put(canvasDir, "generated/team.snap.json", JSON.stringify({ ready: true }));
  put(canvasDir, "generated/product.json", "{}");
  const registry = { settings: canvasOf("Settings", ["profile"]), team: canvasOf("Team", ["team"]), product: canvasOf("Product", EXPLORED) };
  assert.deepEqual(await passRound({ canvasDir, slugs: ["settings"], load: async () => ({ registry }), covers: false }), []);
  assert.ok(readPassed(canvasDir, "settings") && readPassed(canvasDir, "team"));
  assert.equal(readPassed(canvasDir, "product"), null);
});

test("a snap rerun keeps the reviewer's page whole: the last finished canvas is recorded before the run rewrites its screen list", async () => {
  const canvasDir = folder();
  /* A finished canvas that never passed: its own run ended ready, but the run as a whole did not (another canvas failed). */
  const phone = (id) => ({ ...screen(id), device: "phone" });
  const finished = { title: "Home", flows: [{ id: "pages", title: "Pages", screens: [screen("home"), ...EXPLORED.map(phone)] }] };
  put(canvasDir, "shots/home/manifest.json", manifestOf(["home", ...EXPLORED]));
  put(canvasDir, "shots/home/home.webp", "finished picture");
  put(canvasDir, "generated/home.snap.json", JSON.stringify({ ready: true }));
  /* The rerun starts: before it writes anything it settles, then its explorer rewrites the list after its first page visit. */
  const { adopted, end } = await settleBeforeRun({ canvasDir, load: async () => ({ registry: { home: finished } }), pid: process.ppid });
  assert.deepEqual(adopted, ["home"]);
  const rewritten = canvasOf("Home", ["home"]);
  const reader = passedReader(canvasDir);
  assert.deepEqual(reader.canvases({ home: rewritten }), { home: finished }, "every phone screen stays on the page mid-run");
  assert.equal(reader.pictured("home").size, EXPLORED.length + 1);
  end();
  assert.equal(runUnderWay(canvasDir), null, "the mark is gone once the run ends");
});

test("while a snap run is under way nothing is adopted from its half-written files; a killed run's mark counts for nothing", async () => {
  const canvasDir = folder();
  /* No record (say the settle could not load the list); the rerun's explorer has already rewritten the list to one screen. */
  put(canvasDir, "shots/home/manifest.json", manifestOf(["home", "state-0"]));
  put(canvasDir, "generated/home.snap.json", JSON.stringify({ ready: true }));
  const { end } = await settleBeforeRun({ canvasDir, load: async () => { throw new Error("no list"); }, pid: process.ppid });
  assert.equal(runUnderWay(canvasDir), process.ppid, "a live run other than this process");
  assert.equal(runUnderWay(canvasDir, { self: process.ppid }), null, "never the run's own mark");
  const reader = passedReader(canvasDir);
  assert.deepEqual(reader.canvases({ home: canvasOf("Home", ["home"]) }), {}, "left out, never adopted half-written");
  assert.equal(reader.state("home"), null);
  assert.match((await passRound({ canvasDir, slugs: ["home"], ifFinished: true, load: async () => ({ registry: { home: canvasOf("Home", ["home"]) } }), covers: false }))[0], /under way/);
  end();
  /* A run that was killed leaves its mark behind: a process that is gone holds nothing back, and the next run clears it. */
  put(canvasDir, "rounds/_passed/_runs/999999.json", "{}");
  assert.equal(runUnderWay(canvasDir, { alive: () => false }), null);
  const next = await settleBeforeRun({ canvasDir, load: async () => ({ registry: {} }), pid: process.ppid, alive: (pid) => pid !== 999999 });
  assert.deepEqual(readdirSync(path.join(canvasDir, "rounds", "_passed", "_runs")), [`${process.ppid}.json`]);
  next.end();
});

test("frames added to a passed canvas appear with their pictures only when their round passes; until then the last passed state", () => {
  const canvasDir = folder();
  put(canvasDir, "shots/settings/manifest.json", manifestOf(["profile"]));
  put(canvasDir, "shots/settings/profile.webp", "passed picture");
  const passedList = canvasOf("Settings", ["profile"]);
  recordPassed(canvasDir, "settings", { declaration: passedList });
  const reader = passedReader(canvasDir);
  /* A run adds frames to the screen list and starts writing their pictures, then is cut: no pass. */
  const grown = canvasOf("Settings", ["profile", ...EXPLORED]);
  put(canvasDir, "generated/settings.snap.json", JSON.stringify({ ready: null, pid: 1 }));
  put(canvasDir, "shots/settings/manifest.json", manifestOf(["profile", "state-0"]));
  put(canvasDir, "shots/settings/profile.webp", "half-written run's picture");
  assert.deepEqual(reader.canvases({ settings: grown }), { settings: passedList }, "the last passed screen list");
  assert.deepEqual([...reader.pictured("settings")], ["profile"], "the last passed pictures");
  const at = (rel) => reader.resolve(path.join(canvasDir, ...rel.split("/")));
  assert.equal(readFileSync(at("shots/settings/profile.webp"), "utf8"), "passed picture");
  /* Their round passes: the new frames and their pictures together. */
  put(canvasDir, "shots/settings/manifest.json", manifestOf(["profile", ...EXPLORED]));
  recordPassed(canvasDir, "settings", { declaration: grown });
  assert.deepEqual(reader.canvases({ settings: grown }), { settings: grown });
  assert.equal(reader.pictured("settings").size, EXPLORED.length + 1);
});

test("covers: taken after a pass for the canvases whose screens changed or whose cover is missing; never part of a record; a failure keeps the round", async () => {
  const canvasDir = folder();
  const declaration = canvasOf("Settings", ["profile"]);
  const load = async () => ({ registry: { settings: declaration, team: canvasOf("Team", ["team"]) } });
  put(canvasDir, "shots/settings/manifest.json", manifestOf(["profile"]));
  put(canvasDir, "shots/settings/profile.webp", "first");
  put(canvasDir, "shots/team/manifest.json", manifestOf(["team"]));
  put(canvasDir, "shots/team/team.webp", "team");
  const calls = [];
  const take = async (list) => {
    calls.push([...list]);
    for (const slug of list) for (const theme of ["dark", "light"]) put(canvasDir, `shots/${slug}/cover-${theme}.png`, `cover ${calls.length}`);
    return { taken: list, failed: [] };
  };
  /* The first pass of each: both covers taken. */
  assert.deepEqual(await passRound({ canvasDir, slugs: ["settings", "team"], load, covers: take }), []);
  assert.deepEqual(calls, [["settings", "team"]]);
  const reader = passedReader(canvasDir);
  const cover = path.join(canvasDir, "shots", "settings", "cover-dark.png");
  assert.equal(reader.resolve(cover), cover, "a cover is read as it is on disk");
  assert.equal(Object.keys(readPassedFiles(canvasDir, "settings")).some((rel) => rel.includes("cover-")), false, "and is no part of a record");
  /* A round that changed nothing on screen: no cover. Only its manifest moved. */
  put(canvasDir, "shots/settings/manifest.json", `${manifestOf(["profile"])} `);
  assert.deepEqual(await passRound({ canvasDir, slugs: ["settings", "team"], load, covers: take }), []);
  assert.equal(calls.length, 1);
  /* A picture of settings replaced: its cover alone. */
  put(canvasDir, "shots/settings/profile.webp", "second");
  assert.deepEqual(await passRound({ canvasDir, slugs: ["settings", "team"], load, covers: take }), []);
  assert.deepEqual(calls.at(-1), ["settings"]);
  /* A frame added to the screen list: its cover again. */
  declaration.flows[0].screens.push(screen("security"));
  put(canvasDir, "shots/settings/security.webp", "new frame");
  assert.deepEqual(await passRound({ canvasDir, slugs: ["settings"], load, covers: take }), []);
  assert.deepEqual(calls.at(-1), ["settings"]);
  /* A cover that fails, or a cover tool that throws: one line each, the round is recorded all the same, the old cover stays. */
  put(canvasDir, "shots/settings/profile.webp", "third");
  const failing = async (list) => ({ taken: [], failed: list.map((slug) => ({ slug, why: "the page did not draw" })) });
  const said = await passRound({ canvasDir, slugs: ["settings"], load, covers: failing });
  assert.equal(said.length, 1);
  assert.match(said[0], /cover not taken for settings \(the page did not draw\)/);
  assert.equal(readFileSync(reader.resolve(path.join(canvasDir, "shots", "settings", "profile.webp")), "utf8"), "third", "the round passed");
  assert.equal(readFileSync(cover, "utf8"), `cover ${calls.length}`, "the cover from before");
  put(canvasDir, "shots/settings/profile.webp", "fourth");
  const thrown = await passRound({ canvasDir, slugs: ["settings"], load, covers: async () => { throw new Error("no browser"); } });
  assert.match(thrown.join("\n"), /cover not taken for settings \(no browser\)/);
  assert.equal(readFileSync(reader.resolve(path.join(canvasDir, "shots", "settings", "profile.webp")), "utf8"), "fourth");
  /* With no canvas server of this build running, nothing is started and nothing is said: the round recorded. */
  put(canvasDir, "shots/settings/profile.webp", "fifth");
  const none = await passRound({ canvasDir, slugs: ["settings"], load });
  /* With no canvas of this build running there is nothing to photograph from: the pass says nothing and keeps the old cover. */
  assert.equal(none.join("\n"), "");
  assert.equal(readFileSync(reader.resolve(path.join(canvasDir, "shots", "settings", "profile.webp")), "utf8"), "fifth");
  /* A round the waiter finds unfinished records nothing and takes no cover. */
  put(canvasDir, "rounds/settings/20261126-180000/open", "x");
  put(canvasDir, "shots/settings/profile.webp", "sixth");
  const before = calls.length;
  await passRound({ canvasDir, slugs: ["settings"], load, ifFinished: true, covers: take });
  assert.equal(calls.length, before);
  assert.equal(readFileSync(reader.resolve(path.join(canvasDir, "shots", "settings", "profile.webp")), "utf8"), "fifth");
});

const readPassedFiles = (canvasDir, slug) => JSON.parse(readFileSync(path.join(canvasDir, "rounds", "_passed", slug, "index.json"), "utf8")).files;

test("the canvas server: a person's page never lists a canvas a run declared and did not pass; a tool still reads it", async () => {
  const round = await sampleRound();
  made.push(round.root);
  const { canvasApp } = await import(pathToFileURL(path.join(TOOL, "server", "app.mjs")).href);
  const { declareCanvas } = await import(pathToFileURL(path.join(TOOL, "snap.mjs")).href);
  const app = await canvasApp({ projectRoot: round.root });
  try {
    const list = async (page = true) => {
      const response = await app.answer(new Request("http://localhost:4100/api/design-canvas/declaration", { headers: page ? { "sec-fetch-site": "same-origin" } : {} }));
      return response.json();
    };
    const before = await list();
    const slugs = Object.keys(before.canvases);
    assert.ok(slugs.includes(SLUG) && slugs.includes("notes"), `the passed canvas and the finished, photographed one are listed (${slugs.join(", ")})`);
    /* A snap run explores the product, declares its canvas, and is cut before any picture: the try-new case. */
    const explored = {
      generatedAt: new Date().toISOString(),
      appUrl: "http://localhost:3000",
      pages: [],
      kinds: [{ id: "Pages", whatBelongs: "Every page" }],
      flows: [{ id: "pages", title: "Pages", note: "Every page", screens: EXPLORED.map(screen) }],
    };
    put(round.canvasDir, "generated/product.json", `${JSON.stringify(explored, null, 2)}\n`);
    assert.equal(declareCanvas({ root: round.root, canvasDir: round.canvasDir, slug: "product" }), true);
    await app.declaration.reload();
    const tool = await list(false);
    assert.ok(tool.canvases.product, "a tool reads the declaration as it is");
    const during = await list();
    assert.deepEqual(Object.keys(during.canvases), slugs, "the page's list is as it was");
    assert.equal(during.stamp, before.stamp, "an open page is told of no change");
    const home = await app.answer(new Request("http://localhost:4100/design-canvas", { headers: { "sec-fetch-site": "none" } }));
    assert.doesNotMatch(await home.text(), /"product":/, "the home page's data has no card for it");
    /* No cover is taken for it: the waiter's end of the work records nothing while its run is unfinished. */
    const covered = [];
    const take = async (list) => {
      covered.push(...list);
      return { taken: list, failed: [] };
    };
    const refused = await passRound({ canvasDir: round.canvasDir, slugs: ["product"], ifFinished: true, covers: take });
    assert.match(refused.join("\n"), /keeps the last passed round of product/);
    assert.deepEqual(covered, [], "no cover for a canvas that never passed");
    assert.equal(passedReader(round.canvasDir).state("product"), null);
    /* The run comes back, photographs every frame and passes: the canvas is listed with its pictures, and its cover is taken. */
    put(round.canvasDir, "shots/product/manifest.json", manifestOf(EXPLORED));
    put(round.canvasDir, "generated/product.snap.json", JSON.stringify({ ready: true }));
    const lines = await passRound({ canvasDir: round.canvasDir, slugs: ["product"], covers: take });
    assert.deepEqual(lines, []);
    assert.deepEqual(covered.sort(), ["notes", SLUG, "product"].sort(), "the canvas that passed, and every passed canvas that had no cover yet");
    const passed = await list();
    assert.ok(passed.canvases.product, "listed once its round passed");
    assert.equal(passed.canvases.product.flows[0].screens.length, EXPLORED.length);
    assert.notEqual(passed.stamp, before.stamp, "an open page is told the list changed");
  } finally {
    app.stop();
  }
});
