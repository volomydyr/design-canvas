/**
 * The go writes the option files; the plan is shown only once the shared base's contract exists; the base is marked finished
 * (explore-map.mjs --go, --print, --base-ready; directions.mjs `optionFilePlan`, `writeOptionFiles`; explore-go.mjs).
 *
 *   node --test tool/tests/explore-go-files.test.mjs
 *
 * What these tests prove, with no browser started:
 *   - From a finished real run's directions and map, the go writes the same fifteen option files the session wrote by hand,
 *     byte for byte, given each direction's look name; a second go writes nothing and says the files hold the same text; a file
 *     edited since is kept and named, never overwritten.
 *   - On a stack whose options draw the design themselves, the go writes none and says why.
 *   - `lookName` and `build` are checked: a bad name, two directions with one name, and an empty build command are refused.
 *   - --print is refused while base.md is missing, naming what the contract holds; --base-ready needs base.md and writes the marker.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { optionFilePlan, plansFromDirections, readDirections, writeOptionFiles } from "../directions.mjs";
import { baseReadyFile, readBaseReady } from "../explore-go.mjs";
import { scratch, TOOL, TRY05, write } from "./explore-start-helpers.mjs";

const PLAIN_OPTION = { ext: ".js", file: (n, name) => `${n}-${name}.js` };
const LOOKS = { "1-ledger": "ledger", "2-statement": "statement", "3-big-number": "bignumber", "4-cards": "cards", "5-pockets": "pockets" };
const hasTry05 = existsSync(path.join(TRY05, "design-canvas", "project", "explore", "main", "directions.json"));

/** The parts of the real run an exploration's go reads, copied into a scratch project, its option files left out. */
function copyOfTry05() {
  const root = scratch("try05");
  for (const part of ["public/index.html", "design-canvas/settings.json", "design-canvas/rounds/explore-main.go.json", "design-canvas/project/explore/main/map.json", "design-canvas/project/explore/main/directions.json"])
    cpSync(path.join(TRY05, part), path.join(root, part), { recursive: true });
  const file = path.join(root, "design-canvas/project/explore/main/directions.json");
  const directions = JSON.parse(readFileSync(file, "utf8"));
  for (const one of directions.directions) one.lookName = LOOKS[one.id];
  writeFileSync(file, JSON.stringify(directions, null, 2));
  return root;
}
const run = (root, ...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "main", ...args, "--project", root], { encoding: "utf8" });
const optionsOf = (dir) => readdirSync(dir).filter((name) => /^\d+-.+\.js$/.test(name)).sort();

test("the go writes the fifteen option files of the real run, byte for byte", { skip: !hasTry05 && "the reference run is not on this machine" }, () => {
  const root = copyOfTry05();
  const canvasDir = path.join(root, "design-canvas");
  const read = readDirections(canvasDir, "main");
  const map = JSON.parse(readFileSync(path.join(canvasDir, "project/explore/main/map.json"), "utf8"));
  const planned = optionFilePlan({ canvasDir, slug: "main", map, directions: read.directions, option: PLAIN_OPTION });
  assert.equal(planned.files.length, 15);
  for (const one of planned.files) {
    const original = path.join(TRY05, path.relative(root, one.file));
    assert.equal(one.text, readFileSync(original, "utf8"), path.relative(root, one.file));
  }

  const out = run(root, "--go");
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout.match(/^wrote design-canvas\/project\/explore\/main\/\w+\/\d-[a-z-]+\.js$/gm).length, 15);
  for (const page of ["budget", "history", "trends"]) {
    const dir = path.join(canvasDir, "project/explore/main", page);
    assert.deepEqual(optionsOf(dir), optionsOf(path.join(TRY05, "design-canvas/project/explore/main", page)));
    for (const name of optionsOf(dir)) assert.equal(readFileSync(path.join(dir, name), "utf8"), readFileSync(path.join(TRY05, "design-canvas/project/explore/main", page, name), "utf8"));
  }
  assert.match(out.stdout, /If no groundwork fork ran before the print, write the groundwork's code yourself while they write, then .*explore-map\.mjs --canvas main --base-ready\./);

  const edited = path.join(canvasDir, "project/explore/main/budget/2-statement.js");
  writeFileSync(edited, `${readFileSync(edited, "utf8")}// edited\n`);
  const again = run(root, "--go");
  assert.equal(again.status, 0, again.stderr);
  assert.doesNotMatch(again.stdout, /^wrote /m);
  assert.match(again.stdout, /14 option file\(s\) already held the same text\./);
  assert.match(again.stdout, /kept design-canvas\/project\/explore\/main\/budget\/2-statement\.js: it holds other text than the directions make, so it was not overwritten/);
  assert.match(readFileSync(edited, "utf8"), /\/\/ edited\n$/);
});

test("writeOptionFiles never overwrites; other stacks get no option files", () => {
  const root = scratch("files");
  const file = path.join(root, "a", "1-one.js");
  assert.deepEqual(writeOptionFiles([{ file, text: "x\n" }]), { written: [file], same: [], kept: [] });
  assert.deepEqual(writeOptionFiles([{ file, text: "x\n" }]), { written: [], same: [file], kept: [] });
  assert.deepEqual(writeOptionFiles([{ file, text: "y\n" }]), { written: [], same: [], kept: [file] });
  assert.equal(readFileSync(file, "utf8"), "x\n");
  const tsx = optionFilePlan({ canvasDir: root, slug: "s", map: { questions: [] }, directions: [], option: { ext: ".tsx" } });
  assert.match(tsx.problem, /^option files are written at the go only on a plain HTML app/);
  const states = optionFilePlan({
    canvasDir: root,
    slug: "s",
    map: { questions: [{ id: "home", states: [{ id: "default" }, { id: "no-data" }] }] },
    directions: [{ id: "1-ledger", label: "Ledger", note: "A note", pages: { home: {} } }],
    option: PLAIN_OPTION,
  });
  assert.match(states.files[0].text, /\n {2}default: \(\{ el, app \}\) => \{\n[^]*\n {2}"no-data": \(\{ el, app \}\) => \{\n/);
  assert.match(states.files[0].text, /export const look = "ledger";/, "the id without its number when no look name is given");
});

test("lookName and build are checked", () => {
  const map = { questions: [{ id: "home", states: [{ id: "default" }] }] };
  const base = (extra) => ({ id: "1-ledger", label: "Ledger", note: "A note", pages: { home: { answers: "x" } }, ...extra });
  assert.match(plansFromDirections([base({ lookName: "Ledger Look" })], map, { slug: "s" }).problems.join("\n"), /"lookName" is the name the app's look switch knows this direction by/);
  const twice = plansFromDirections([base({ lookName: "same" }), { ...base({ lookName: "same" }), id: "2-other" }], map, { slug: "s" }).problems.join("\n");
  assert.match(twice, /direction 2-other: its look name "same" is another direction's/);
  const root = scratch("build");
  write(root, "design-canvas/project/explore/s/directions.json", JSON.stringify({ build: " ", directions: [base({})] }));
  assert.match(readDirections(path.join(root, "design-canvas"), "s").error, /"build" is the shell command that rebuilds the app/);
  write(root, "design-canvas/project/explore/s/directions.json", JSON.stringify({ build: "python3 build.py", directions: [base({})] }));
  assert.equal(readDirections(path.join(root, "design-canvas"), "s").build, "python3 build.py");
});

test("--print waits for base.md; --base-ready needs it filled and writes the marker", { skip: !hasTry05 && "the reference run is not on this machine" }, () => {
  const root = copyOfTry05();
  const canvasDir = path.join(root, "design-canvas");
  const printed = run(root, "--print");
  assert.equal(printed.status, 1);
  assert.match(printed.stderr, /design-canvas\/evidence\/main\/base\.md does not exist yet\. The contract of the shared base is written before the plan is shown, because builders start from it: run .*explore-map\.mjs --canvas main --base, then fill its FILL section\./);
  const early = run(root, "--base-ready");
  assert.equal(early.status, 1);
  assert.equal(existsSync(baseReadyFile(canvasDir, "main")), false);
  write(root, "design-canvas/evidence/main/base.md", "# The shared base\nFILL: the data and handlers\n");
  assert.match(run(root, "--base-ready").stderr, /still holds a FILL line/);
  write(root, "design-canvas/evidence/main/base.md", "# The shared base\n");
  const ready = run(root, "--base-ready");
  assert.equal(ready.status, 0, ready.stderr);
  assert.match(ready.stdout, /the shared base of main is marked finished \(design-canvas\/rounds\/explore-main\.base-ready\.json\)/);
  assert.match(readBaseReady(canvasDir, "main").at, /^\d{4}-\d\d-\d\dT/);
  rmSync(baseReadyFile(canvasDir, "main"));
  assert.equal(readBaseReady(canvasDir, "main"), null);
});
