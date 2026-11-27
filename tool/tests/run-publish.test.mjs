/**
 * A whole snap run reaches the reviewer once, complete. It proves:
 *
 *   - a run that does not end ready publishes nothing: a canvas whose own check passed inside it is never adopted, by the server or
 *     a later pass, and a run cut before its verdict neither; a canvas from before the run's verdict was recorded is still adopted
 *   - a run's canvases pass together, in one pass after the verdict is written into each canvas's record
 *   - covers: after a pass, every passed canvas without a current cover gets one, not only the ones whose screens changed
 *   - the Design System asked for once is built again by a later run without the flag when it is missing or out of date
 *   - canvas order: flows.ts entries follow the run's order, and the generated declaration carries `order`
 *   - the run's one progress: done never reaches the total before the run ends
 *
 *   node --test tool/tests/run-publish.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { snapRunFile } from "../check-canvas.mjs";
import { adoptUnpassed, coversDue, passedReader, passRound, readPassed, readRunProgress, recordPassed, reportRunProgress } from "../passed-state.mjs";
import { capturingLabel, declareCanvas, endSnapRecords, recordSnapRun, rememberedSystem, rememberSystemAsked, systemAsked, withEntry } from "../snap.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const project = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "run-publish-")));
  made.push(dir);
  return { root: dir, canvasDir: path.join(dir, "design-canvas") };
};
const put = (canvasDir, rel, text) => {
  const file = path.join(canvasDir, ...rel.split("/"));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const canvasOf = (title, ids) => ({ title, flows: [{ id: "pages", title: "Pages", screens: ids.map((id) => ({ id, label: id, route: `/${id}`, kind: "Pages" })) }] });
const manifestOf = (ids) => JSON.stringify({ shots: ids.map((id) => ({ screenId: id, hash: `h-${id}` })) });
/* A canvas a run captured and checked on its own: its pictures and its own outcome, as snap records it mid-run. */
const capturedInRun = (canvasDir, slug) => {
  put(canvasDir, `shots/${slug}/manifest.json`, manifestOf([slug]));
  put(canvasDir, `shots/${slug}/${slug}.webp`, `picture of ${slug}`);
  put(canvasDir, `rounds/${slug}/last-run.json`, JSON.stringify({ failed: [] }));
  recordSnapRun(canvasDir, slug, { ready: true, line: "PASS" });
};

test("a run that does not end ready publishes nothing: no adoption of a canvas whose own check passed in it", async () => {
  const { canvasDir } = project();
  const live = { home: canvasOf("Home", ["home"]), history: canvasOf("History", ["history"]), shortcut: canvasOf("Shortcut", ["shortcut"]) };
  for (const slug of Object.keys(live)) capturedInRun(canvasDir, slug);
  /* Cut before its verdict (the record still says the run is deciding): nothing listed. */
  const reader = passedReader(canvasDir);
  assert.deepEqual(Object.keys(reader.canvases(live)), [], "a run cut before its verdict");
  /* The run ends NOT READY: each canvas's own check passed, the run did not. Nothing listed, nothing adopted by a later pass. */
  endSnapRecords(canvasDir, Object.keys(live), false);
  assert.deepEqual(Object.keys(reader.canvases(live)), [], "a run that ended NOT READY");
  assert.deepEqual(adoptUnpassed(canvasDir, live), []);
  const load = async () => ({ registry: live });
  await passRound({ canvasDir, slugs: [], load, covers: false });
  for (const slug of Object.keys(live)) assert.equal(readPassed(canvasDir, slug), null, `${slug} is not recorded by another canvas's pass`);
  /* The next run ends ready: every canvas it made passes at once, in one pass. */
  endSnapRecords(canvasDir, Object.keys(live), true);
  assert.deepEqual(await passRound({ canvasDir, slugs: Object.keys(live), load, covers: false }), []);
  assert.deepEqual(Object.keys(passedReader(canvasDir).canvases(live)).sort(), Object.keys(live).sort());
});

test("a canvas recorded before the run's verdict was kept is still adopted, as finished work from an earlier version", () => {
  const { canvasDir } = project();
  put(canvasDir, "shots/team/manifest.json", manifestOf(["team"]));
  put(canvasDir, "shots/team/team.webp", "finished");
  put(canvasDir, "rounds/team/last-run.json", JSON.stringify({ failed: [] }));
  put(canvasDir, "generated/team.snap.json", JSON.stringify({ ready: true, line: "PASS" }));
  assert.deepEqual(adoptUnpassed(canvasDir, { team: canvasOf("Team", ["team"]) }), ["team"]);
});

test("snap passes a run's canvases together, once, after writing the run's verdict into each of their records", () => {
  const source = readFileSync(path.join(TOOL, "snap.mjs"), "utf8");
  const verdict = source.indexOf("const verdict = snapVerdict(");
  const ended = source.indexOf("endSnapRecords(CANVAS_DIR, results.map(");
  const passed = source.indexOf("if (verdict.ready) for (const line of await passRound({ canvasDir: CANVAS_DIR, slugs: results.map(");
  assert.ok(verdict > 0 && ended > verdict && passed > ended, "verdict, then every record, then one pass of every canvas");
  assert.equal(source.match(/await passRound\(/g).length, 1, "no canvas is passed on its own while the run goes on");
  const { canvasDir } = project();
  recordSnapRun(canvasDir, "home", { ready: null, pid: 1 });
  assert.equal(JSON.parse(readFileSync(snapRunFile(canvasDir, "home"), "utf8")).runReady, null);
  endSnapRecords(canvasDir, ["home"], true);
  assert.equal(JSON.parse(readFileSync(snapRunFile(canvasDir, "home"), "utf8")).runReady, true);
});

test("covers: every passed canvas without a current cover gets one, including one first recorded with none", async () => {
  const { canvasDir } = project();
  const live = { home: canvasOf("Home", ["home"]), settings: canvasOf("Settings", ["settings"]), spend: canvasOf("Spend", ["spend"]) };
  for (const slug of Object.keys(live)) {
    put(canvasDir, `shots/${slug}/manifest.json`, manifestOf([slug]));
    put(canvasDir, `shots/${slug}/${slug}.webp`, slug);
  }
  /* Two canvases recorded earlier with no canvas server running: no cover. */
  recordPassed(canvasDir, "settings", { declaration: live.settings });
  recordPassed(canvasDir, "spend", { declaration: live.spend });
  assert.deepEqual(coversDue(canvasDir, Object.keys(live)).sort(), ["settings", "spend"]);
  const calls = [];
  const take = async (list) => {
    calls.push([...list].sort());
    for (const slug of list) for (const theme of ["dark", "light"]) put(canvasDir, `shots/${slug}/cover-${theme}.png`, "cover");
    return { taken: list, failed: [] };
  };
  /* A pass of home alone, whose screens did not change the others': all three get a cover. */
  assert.deepEqual(await passRound({ canvasDir, slugs: ["home"], load: async () => ({ registry: live }), covers: take }), []);
  assert.deepEqual(calls, [["home", "settings", "spend"]]);
  assert.deepEqual(coversDue(canvasDir, Object.keys(live)), []);
  /* A cover older than its canvas's last screen change is taken again; one only missing its light theme too. */
  const old = new Date(Date.now() - 60_000);
  utimesSync(path.join(canvasDir, "shots", "spend", "cover-dark.png"), old, old);
  put(canvasDir, "shots/spend/spend.webp", "changed");
  recordPassed(canvasDir, "spend", { declaration: live.spend });
  rmSync(path.join(canvasDir, "shots", "settings", "cover-light.png"));
  assert.deepEqual(coversDue(canvasDir, Object.keys(live)).sort(), ["settings", "spend"]);
  /* A pass that changed nothing keeps a current cover. */
  recordPassed(canvasDir, "home", { declaration: live.home });
  assert.equal(coversDue(canvasDir, ["home"]).length, 0);
});

test("the Design System asked for once is built again without the flag when it is missing or out of date, said in one line", () => {
  const { canvasDir } = project();
  assert.equal(rememberedSystem({ canvasDir, saved: null }), null, "never asked: nothing");
  const saved = { scope: "all", canvases: [] };
  assert.equal(rememberedSystem({ canvasDir, asked: "all", saved }), null, "asked now: the flag decides");
  const missing = rememberedSystem({ canvasDir, saved });
  assert.equal(missing.scope, "all");
  assert.match(missing.line, /^the Design System the reviewer asked for is missing, so this run builds and photographs it/);
  /* Built from no screens (no part): still missing. */
  put(canvasDir, "shots/_system/manifest.json", JSON.stringify({ sets: [] }));
  assert.match(rememberedSystem({ canvasDir, saved }).line, /is missing/);
  put(canvasDir, "shots/_system/manifest.json", JSON.stringify({ sets: [{ id: "button" }] }));
  const past = new Date(Date.now() - 60_000);
  utimesSync(path.join(canvasDir, "shots", "_system", "manifest.json"), past, past);
  put(canvasDir, "shots/home/manifest.json", manifestOf(["home"]));
  assert.match(rememberedSystem({ canvasDir, saved }).line, /is older than the screens of home, so this run builds it again/);
  /* Current: nothing to do. */
  put(canvasDir, "shots/_system/manifest.json", JSON.stringify({ sets: [{ id: "button" }] }));
  assert.equal(rememberedSystem({ canvasDir, saved }), null);
  /* A canvas scope looks at its own canvases only. */
  utimesSync(path.join(canvasDir, "shots", "_system", "manifest.json"), past, past);
  assert.equal(rememberedSystem({ canvasDir, saved: { scope: "canvas", canvases: ["settings"] } }), null);
  const source = readFileSync(path.join(TOOL, "snap.mjs"), "utf8");
  assert.match(source, /if \(scopeAsked\) rememberSystemAsked\(CANVAS_DIR, /, "a run's --system-scope is kept");
  assert.match(source, /rememberedSystem\(\{ canvasDir: CANVAS_DIR, asked: scopeAsked, saved: systemAsked\(CANVAS_DIR\) \}\)/);
  /* Kept by snap's flag only: a scope file of the project alone is no request. */
  const fresh = project();
  put(fresh.canvasDir, "project/system-scope.json", JSON.stringify({ scope: "all", canvases: [] }));
  assert.equal(systemAsked(fresh.canvasDir), null);
  rememberSystemAsked(fresh.canvasDir, { scope: "canvas", canvases: ["home"] });
  assert.deepEqual(systemAsked(fresh.canvasDir), { scope: "canvas", canvases: ["home"] });
  assert.match(source, /systemWork\(\{ canvasDir: CANVAS_DIR, asked: scopeAsked \?\? remembered\?\.scope \?\? null, fromCode \}\)/);
  assert.match(source, /if \(remembered && work === "asked" && plan\.system\) say\(remembered\.line\);/);
  assert.match(source, /asked: work === "asked" && plan\.system && Boolean\(scopeAsked\)/, "a remembered Design System never makes a run only the Design System");
});

test("canvas order: flows.ts follows the run's order whatever order canvases are declared in; the declaration carries it", () => {
  const { root, canvasDir } = project();
  put(canvasDir, "project/flows.ts", 'import type { CanvasRegistry } from "../core/types";\n\nexport const CANVASES: CanvasRegistry = {\n};\n');
  const orders = new Map([["first-run", 0], ["home", 1], ["history", 2], ["settings", 3]]);
  for (const slug of ["settings", "home", "first-run", "history"]) assert.equal(declareCanvas({ root, canvasDir, slug, order: orders.get(slug), orders }), true);
  declareCanvas({ root, canvasDir, slug: "extra" });
  const flows = readFileSync(path.join(canvasDir, "project", "flows.ts"), "utf8");
  const entries = [...flows.slice(flows.indexOf("CANVASES")).matchAll(/^\s+"?([a-z-]+)"?: /gm)].map((one) => one[1]);
  assert.deepEqual(entries, ["first-run", "home", "history", "settings", "extra"], "in order, a canvas with no order last");
  assert.match(readFileSync(path.join(canvasDir, "project", "canvases", "history.ts"), "utf8"), /\n {2}order: 2,\n/);
  assert.doesNotMatch(readFileSync(path.join(canvasDir, "project", "canvases", "extra.ts"), "utf8"), /order:/, "missing order: none written");
  /* An entry the project already has keeps its place; a new one goes before the first with a later place. */
  const text = 'export const CANVASES = {\n  home: HomeCanvas,\n  settings: SettingsCanvas,\n};\n';
  assert.equal(withEntry(text, "  history: HistoryCanvas,", 2, orders), 'export const CANVASES = {\n  home: HomeCanvas,\n  history: HistoryCanvas,\n  settings: SettingsCanvas,\n};\n');
});

test("the run's one progress names the canvases in design words and is never done before the run ends", () => {
  const { canvasDir } = project();
  assert.equal(capturingLabel([]), "Capturing the canvases");
  assert.equal(capturingLabel(["Home"]), "Capturing Home");
  assert.equal(capturingLabel(["Home", "History", "Trends"]), "Capturing Home and 2 more");
  reportRunProgress(canvasDir, { label: "Exploring the app" }, { fresh: true, pid: 4242 });
  reportRunProgress(canvasDir, { label: "Opening the canvas", done: 8, total: 8 }, { pid: 4242 });
  const running = readRunProgress(canvasDir);
  assert.equal(running.done, 7, "one unit is the end of the run");
  assert.equal(running.endedAt, null);
  reportRunProgress(canvasDir, { endedAt: new Date().toISOString(), ready: true, label: "Canvases ready", done: 8 }, { pid: 4242 });
  assert.equal(readRunProgress(canvasDir).done, 8);
  assert.equal(readRunProgress(canvasDir).ready, true);
  /* A new run starts its own record. */
  reportRunProgress(canvasDir, { label: "Exploring the app" }, { fresh: true, pid: 4343 });
  assert.equal(readRunProgress(canvasDir).ready, null);
});
