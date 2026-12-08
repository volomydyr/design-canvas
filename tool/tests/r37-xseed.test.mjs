/**
 * The sample a browser-stored app is photographed with is built by sample.mjs from the project's own builder and records: the
 * same bytes on every fresh copy of an unchanged app, full enough to reach a part drawn only for more than one record of a kind
 * and a part drawn only once an optional field is set, kept across runs and unrelated edits, and checked at the run's start.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, appendFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { buildSample, sampleProblems, countGates, literalRecords } from "../sample.mjs";

const WORK = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", ".work", "r37-xseed-tests");
mkdirSync(WORK, { recursive: true });

/* The app draws "Change main" only when there is more than one goal (an alias of a filtered list), and "Add a date" only once a
   goal has a target; `target` is also read off events, so a name scan alone cannot tell the two apart. */
const APP = `
const state = JSON.parse(localStorage.getItem("pocket.v1"));
function draw() {
  const goals = state.items.filter((one) => one.kind === "goal");
  const many = goals.length > 1;
  if (many) button("Change main");
  for (const goal of goals) if (goal.target > 0) button(goal.due ? "By " + goal.due : "Add a date");
  document.onclick = (ev) => { if (ev.target.closest("button")) return; };
  if (state.kind === "savings") return;
}
`;
const BUILDER = `
const items = [
  { id: "food", name: "Food", kind: "spend", amount: 300 },
  { id: "cafe", name: "Cafe", kind: "spend", amount: 45 },
  { id: "rent", name: "Rent", kind: "bill", amount: 900 },
  { id: "phone", name: "Phone", kind: "bill", amount: 20 },
  { id: "home", name: "Home", kind: "goal", amount: 0 },
];
process.stdout.write(JSON.stringify({ app: "pocket", created: Date.UTC(2026, 9, 1, 8), saved: Date.UTC(2026, 9, 30, 12), items }));
`;
const TEST_A = `import "./fixture.mjs";\n`;
const TEST_B = `import "./fixture.mjs";
const extra = [
  { id: "car", name: "Car", kind: "goal", amount: 150, target: 12000, due: "2027-12" },
  { id: "trip", name: "Trip", kind: "goal", amount: 50 },
  { width: 390, height: 844, scale: 3 },
];
`;

function makeApp(name, { tests = true } = {}) {
  const root = mkdtempSync(path.join(WORK, `${name}-`));
  mkdirSync(path.join(root, "src"), { recursive: true });
  writeFileSync(path.join(root, "src", "app.js"), APP);
  if (tests) {
    mkdirSync(path.join(root, "tests"), { recursive: true });
    writeFileSync(path.join(root, "tests", "fixture.mjs"), BUILDER);
    writeFileSync(path.join(root, "tests", "a.test.mjs"), TEST_A);
    writeFileSync(path.join(root, "tests", "b.test.mjs"), TEST_B);
  }
  return root;
}

const seedOf = (root) => readFileSync(path.join(root, "design-canvas", "seeds", "pocket.v1.json"), "utf8");
const settingsOf = (root) => JSON.parse(readFileSync(path.join(root, "design-canvas", "settings.json"), "utf8"));
/* What the start check reads: loadSettings' answer, file paths made absolute. */
const loaded = (root) => {
  const settings = settingsOf(root);
  for (const area of Object.values(settings.storage ?? {}))
    for (const value of Object.values(area)) if (value && typeof value === "object") value.file = path.resolve(root, value.file);
  return settings;
};


test("before: the base the project builds misses both gated parts", async () => {
  const root = makeApp("before");
  const { pickBase } = await import("../sample.mjs");
  const base = pickBase(root).value;
  assert.equal(base.items.filter((one) => one.kind === "goal").length, 1, "one goal: Change main is never drawn");
  assert.ok(!base.items.some((one) => one.target > 0), "no target: Add a date is never drawn");
  assert.ok(countGates(APP), "the app compares a list's length to 1");
  assert.ok(literalRecords(root).some((one) => one.record.id === "car"), "the project's own tests hold a fuller goal");
});

test("after: two fresh copies get the same full sample, byte for byte, and a pinned clock from the data", () => {
  const one = makeApp("copy1");
  const two = makeApp("copy2");
  const first = buildSample(one, { key: "pocket.v1" });
  const second = buildSample(two, { key: "pocket.v1" });
  assert.equal(first.status, "built");
  assert.equal(second.status, "built");
  assert.equal(seedOf(one), seedOf(two));

  const sample = JSON.parse(seedOf(one));
  const goals = sample.items.filter((item) => item.kind === "goal");
  assert.ok(goals.length > 1, "more than one goal: Change main is drawn");
  assert.ok(goals.some((goal) => goal.target > 0 && goal.due), "a goal with a target and a date");
  assert.equal(sample.items.length, 6, "one record closes all three gaps; nothing else is added");
  assert.deepEqual(first.left, []);

  const settings = settingsOf(one);
  assert.deepEqual(settings.storage, { local: { "pocket.v1": { file: "design-canvas/seeds/pocket.v1.json" } } });
  const latest = new Date(Date.UTC(2026, 9, 30, 12));
  assert.equal(new Date(settings.clock).getTime(), latest.getTime(), "the clock is the sample's latest time, not today");
  assert.deepEqual(sampleProblems(one, loaded(one)), []);
});

test("kept: a second run and an unrelated code edit leave the bytes as they were", () => {
  const root = makeApp("kept");
  buildSample(root, { key: "pocket.v1" });
  const bytes = seedOf(root);
  assert.equal(buildSample(root, { key: "pocket.v1" }).status, "kept");
  appendFileSync(path.join(root, "src", "app.js"), "\nfunction unrelated() { return 3 + 4; }\n");
  assert.deepEqual(sampleProblems(root, loaded(root)), []);
  assert.equal(buildSample(root, { key: "pocket.v1" }).status, "kept");
  assert.equal(seedOf(root), bytes);
});

test("a changed data shape is named at the start and rebuilt by the tool", () => {
  const root = makeApp("shape");
  buildSample(root, { key: "pocket.v1" });
  appendFileSync(path.join(root, "src", "app.js"), "\nif (goal.photo) show(goal.photo);\n");
  appendFileSync(path.join(root, "tests", "b.test.mjs"), `\nconst more = { id: "bike", name: "Bike", kind: "goal", amount: 10, photo: "bike.jpg" };\n`);
  assert.match(sampleProblems(root, loaded(root)).join("\n"), /data shape changed/);
  assert.equal(buildSample(root, { key: "pocket.v1" }).status, "built");
  assert.ok(JSON.parse(seedOf(root)).items.some((item) => item.photo));
  assert.deepEqual(sampleProblems(root, loaded(root)), []);
});

test("the start refuses a hand-written or hand-edited sample, never the reviewer's own data", () => {
  const root = makeApp("hand");
  mkdirSync(path.join(root, "design-canvas", "seeds"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "seeds", "budget.json"), JSON.stringify({ items: [] }));
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ storage: { local: { "pocket.v1": { file: "design-canvas/seeds/budget.json" } } } }));
  assert.match(sampleProblems(root, loaded(root)).join("\n"), /sample\.mjs did not build/);

  buildSample(root, { key: "pocket.v1" });
  writeFileSync(path.join(root, "design-canvas", "seeds", "pocket.v1.json"), seedOf(root).replace("Car", "Van"));
  assert.match(sampleProblems(root, loaded(root)).join("\n"), /changed after sample\.mjs built it/);

  const theirs = JSON.stringify({ items: [{ id: "x", name: "Theirs", kind: "goal" }] });
  writeFileSync(path.join(root, "design-canvas", "seeds", "theirs.json"), theirs);
  assert.equal(buildSample(root, { key: "pocket.v1", theirs: "design-canvas/seeds/theirs.json" }).status, "theirs");
  assert.deepEqual(settingsOf(root).storage.local["pocket.v1"], { file: "design-canvas/seeds/theirs.json", theirs: true });
  assert.deepEqual(sampleProblems(root, loaded(root)), []);
  assert.equal(readFileSync(path.join(root, "design-canvas", "seeds", "theirs.json"), "utf8"), theirs, "used exactly as given");
});

test("a project with no builder writes nothing, so the sample is asked as before", () => {
  const root = makeApp("bare", { tests: false });
  const done = buildSample(root, { key: "pocket.v1" });
  assert.equal(done.status, "no-base");
  assert.ok(!existsSync(path.join(root, "design-canvas", "seeds")));
  assert.match(done.lines.join("\n"), /opening question/);
});
