/**
 * A note asking to remove a frame the explorer made. The explorer's output (design-canvas/generated/<slug>.json) is spread by its
 * canvas file, which the hook keeps whole, so such a frame leaves by a record instead (explorer-removals.mjs).
 *
 *   node --test tool/tests/explorer-removal.test.mjs
 *
 * What these tests prove:
 *   - `drain.mjs --removed` on a note whose frame the explorer made takes the frame out of the explorer's output, records it in
 *     generated/<slug>.removed.json and marks the note worked with no frame, with and without a hand-written frame standing for
 *     it (`explored`), and on a canvas whose explorer output is that one page.
 *   - The check (`explorerProblems`) passes afterwards: the frame is no longer reached, and a hand-written frame's claim of it
 *     is no longer checked.
 *   - The next explorer run does not bring it back: every writer of the explorer's output goes through `writeExplored`, which
 *     leaves recorded states out, matched by id or by address, presses and device.
 *   - A page at rest and a state reached by pressing are different states: removing one keeps the other.
 *   - A canvas left with no screens (its every explorer frame removed, none written by hand) says so in plain words, with what
 *     can be done: explore other pages onto it, or set it aside with `snap.mjs --remove-canvas` once its notes are approved,
 *     which keeps everything under design-canvas/rounds/. A snap run that made and checked nothing is never called ready.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { explorerProblems } from "../check-canvas.mjs";
import { emptyCanvasLines, explorerRemovals, removeCanvas, withoutRemoved, writeExplored } from "../explorer-removals.mjs";
import { snapVerdict } from "../snap.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, "..");
const made = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-explorer-removal-"));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const SENT = "2026-11-02T10:00:00.000Z";
const note = (id, screenId, extra = {}) => ({ id, screenId, note: "Remove this screen", createdAt: "2026-11-01T10:00:00.000Z", handedOffAt: SENT, ...extra });

/** The explorer's output when the account settings page was the one page it reached, a page with one state. */
const ONE_PAGE = {
  generatedAt: "2026-11-01T09:00:00.000Z",
  appUrl: "http://localhost:3000",
  pages: ["/settings/account"],
  kinds: [{ id: "Pages", whatBelongs: "Pages with one state" }],
  flows: [
    {
      id: "pages",
      title: "Pages",
      note: "Pages with one state, side by side",
      screens: [{ id: "settings-account", label: "Account", route: "/settings/account", steps: [], kind: "Pages", soloKind: true }],
      edges: [],
      groupedOnly: true,
    },
  ],
};

/** A page with a state reached by pressing: its page at rest, and its edit form open. */
const PRESSED = {
  generatedAt: "2026-11-01T09:00:00.000Z",
  appUrl: "http://localhost:3000",
  pages: ["/settings/account", "/settings/billing"],
  kinds: [
    { id: "Account", whatBelongs: "The states of Account" },
    { id: "Pages", whatBelongs: "Pages with one state" },
  ],
  flows: [
    {
      id: "page-settings-account",
      title: "Account",
      note: "What /settings/account shows and what pressing its controls opens",
      screens: [
        { id: "settings-account", label: "Account", route: "/settings/account", steps: [], kind: "Account" },
        { id: "settings-account-edit", label: "Edit open", route: "/settings/account", steps: [{ click: "Edit" }], kind: "Account" },
      ],
      edges: [{ from: "settings-account", to: "settings-account-edit", label: "Edit" }],
    },
    {
      id: "pages",
      title: "Pages",
      note: "Pages with one state, side by side",
      screens: [{ id: "settings-billing", label: "Billing", route: "/settings/billing", steps: [], kind: "Pages", soloKind: true }],
      edges: [],
      groupedOnly: true,
    },
  ],
};

const explorerIds = (explored) => explored.flows.flatMap((flow) => flow.screens.map((one) => one.id));

/** A throwaway project holding the explorer's output for the canvas `main`, and a manifest of its frames. */
function project(explored) {
  const root = scratch();
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
  writeFileSync(path.join(canvasDir, "generated", "main.json"), `${JSON.stringify(explored, null, 2)}\n`);
  const shots = path.join(canvasDir, "shots", "main");
  mkdirSync(shots, { recursive: true });
  const ids = [...explorerIds(explored), "account-hand", "account-hand-wide"];
  writeFileSync(path.join(shots, "manifest.json"), JSON.stringify({ shots: ids.map((screenId) => ({ screenId, url: "/settings/account", capturedAt: "2026-11-05T10:00:00.000Z", hash: `h-${screenId}` })) }));
  return { root, canvasDir };
}
const readOutput = (canvasDir) => JSON.parse(readFileSync(path.join(canvasDir, "generated", "main.json"), "utf8"));

/** A stand-in canvas server whose declared frames are read from the project at each request, as the real one reloads them. */
async function standIn(comments, declared) {
  const sent = [];
  const server = http.createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      if (request.method === "PATCH") sent.push(JSON.parse(body));
      response.end(JSON.stringify({ comments, screens: declared().map((id) => ({ id })) }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { sent, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

const cleanEnv = (root) => {
  const base = { ...process.env };
  for (const key of Object.keys(base)) if (key.startsWith("CANVAS_")) delete base[key];
  return { ...base, CANVAS_ANSWERS_FILE: path.join(root, "machine", "answers.json") };
};
function drain(root, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(TOOL, "drain.mjs"), "--canvas", "main", ...args, "--project", root], { cwd: root, env: cleanEnv(root) });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    setTimeout(() => child.kill("SIGKILL"), 60_000).unref();
  });
}

/** Two hand-written frames of the same page that stay; the first stands for the explorer's frame when `claims`. */
const handFrames = (claims) => [
  { id: "account-hand", route: "/settings/account", ...(claims ? { explored: "settings-account" } : {}) },
  { id: "account-hand-wide", route: "/settings/account?wide=1", steps: [{ click: "Wide" }] },
];
/** The canvas's frames as its file declares them: the explorer's output spread, then the hand-written ones. */
const declaredOf = (canvasDir, claims) => [...explorerIds(readOutput(canvasDir)).map((id) => ({ id, ...readOutput(canvasDir).flows.flatMap((f) => f.screens).find((one) => one.id === id) })), ...handFrames(claims)];

for (const claims of [false, true]) {
  test(`--removed takes out an explorer frame that is the canvas's one explored page, ${claims ? "with" : "without"} a hand-written frame standing for it, and the check passes`, async () => {
    const { root, canvasDir } = project(ONE_PAGE);
    assert.deepEqual(explorerProblems({ canvasDir, slug: "main", screens: declaredOf(canvasDir, claims) }), [], "the canvas passes before the removal");
    const server = await standIn([note("c9", "settings-account")], () => declaredOf(canvasDir, claims).map((one) => one.id));
    try {
      const out = await drain(root, ["--ids", "c9", "--removed", "--canvas-url", server.url]);
      assert.equal(out.code, 0, out.stderr);
      assert.match(out.stdout, /took settings-account out of design-canvas\/generated\/main\.json/);
      assert.match(out.stdout, /the next snap leaves it out/);
      assert.deepEqual(server.sent, [{ ids: ["c9"], consumed: true, removed: true }]);
    } finally {
      await server.close();
    }
    assert.deepEqual(readOutput(canvasDir).flows, [], "the explorer's output no longer holds the frame, nor its empty flow");
    assert.deepEqual(readOutput(canvasDir).kinds, []);
    assert.deepEqual(readOutput(canvasDir).pages, ["/settings/account"], "the explorer's scope is kept, so the next run explores the same page");
    assert.deepEqual(
      explorerRemovals(canvasDir, "main").map(({ id, route, steps, notes }) => ({ id, route, steps, notes })),
      [{ id: "settings-account", route: "/settings/account", steps: [], notes: ["c9"] }],
    );
    const left = declaredOf(canvasDir, claims);
    assert.deepEqual(left.map((one) => one.id), ["account-hand", "account-hand-wide"], "the hand-written frames stay");
    assert.deepEqual(explorerProblems({ canvasDir, slug: "main", screens: left }), [], "the check passes after the removal");
  });
}

test("--removed on a state reached by pressing takes only that state; its page at rest stays, and a later run keeps it out", async () => {
  const { root, canvasDir } = project(PRESSED);
  const server = await standIn([note("c4", "settings-account-edit")], () => declaredOf(canvasDir, false).map((one) => one.id));
  try {
    const out = await drain(root, ["--ids", "c4", "--removed", "--canvas-url", server.url]);
    assert.equal(out.code, 0, out.stderr);
  } finally {
    await server.close();
  }
  const output = readOutput(canvasDir);
  assert.deepEqual(explorerIds(output), ["settings-account", "settings-billing"]);
  assert.deepEqual(output.flows[0].edges, [], "the press that opened it goes with it");
  assert.equal(output.flows[0].screens[0].soloKind, true, "the page left alone in its section is marked as the explorer marks one");
  assert.deepEqual(explorerProblems({ canvasDir, slug: "main", screens: declaredOf(canvasDir, false) }), []);
  /* The next explorer run reaches the state again, under another id: it is still left out. */
  const again = structuredClone(PRESSED);
  again.flows[0].screens[1].id = "settings-account-edit-2";
  again.flows[0].edges[0].to = "settings-account-edit-2";
  writeExplored(canvasDir, "main", again);
  assert.deepEqual(explorerIds(readOutput(canvasDir)), ["settings-account", "settings-billing"]);
});

test("a page at rest and a state reached by pressing are different states: removing either keeps the other", () => {
  const rest = { id: "settings-account", route: "/settings/account", steps: [] };
  const pressed = { id: "settings-account-edit", route: "/settings/account", steps: [{ click: "Edit" }] };
  const withoutRest = withoutRemoved(PRESSED, [rest]);
  assert.deepEqual(explorerIds(withoutRest), ["settings-account-edit", "settings-billing"]);
  assert.equal(withoutRest.flows[0].screens[0].soloKind, true);
  assert.deepEqual(explorerIds(withoutRemoved(PRESSED, [pressed])), ["settings-account", "settings-billing"]);
  /* By what it is when the id changed: the same address without its query, the same presses, the same device. */
  assert.deepEqual(explorerIds(withoutRemoved(PRESSED, [{ id: "old-id", route: "/settings/account?tab=1", steps: [] }])), ["settings-account-edit", "settings-billing"]);
  assert.deepEqual(explorerIds(withoutRemoved(PRESSED, [{ id: "old-id", route: "/settings/account", steps: [], device: "phone" }])), explorerIds(PRESSED), "a phone state is not the desktop one");
  assert.equal(withoutRemoved(PRESSED, []), PRESSED, "with nothing removed the output is written as the explorer made it");
});

test("the next snap does not bring a removed frame back: every writer of the explorer's output leaves recorded states out", async () => {
  const { root, canvasDir } = project(ONE_PAGE);
  const server = await standIn([note("c9", "settings-account")], () => declaredOf(canvasDir, false).map((one) => one.id));
  try {
    assert.equal((await drain(root, ["--ids", "c9", "--removed", "--canvas-url", server.url])).code, 0);
  } finally {
    await server.close();
  }
  writeExplored(canvasDir, "main", ONE_PAGE);
  assert.deepEqual(readOutput(canvasDir).flows, [], "the explorer's next output, written as every writer writes it, leaves the frame out");
  assert.ok(existsSync(path.join(canvasDir, "generated", "main.removed.json")));
  /* The explorer (browser and device) and snap's page split write the output only through writeExplored. */
  const ownWrites = {
    "explore.mjs": /writeFileSync\(file, `\$\{JSON\.stringify\(\{ generatedAt/,
    "explore-device.mjs": /writeFileSync\(file, `\$\{JSON\.stringify\(explored/,
    "snap.mjs": /writeFileSync\(path\.join\(CANVAS_DIR, "generated", `\$\{page\.slug\}\.json`\)/,
  };
  for (const [file, own] of Object.entries(ownWrites)) {
    const source = readFileSync(path.join(TOOL, file), "utf8");
    assert.match(source, /writeExplored\(/, `${file} writes the explorer's output through writeExplored`);
    assert.doesNotMatch(source, own, `${file} writes no explorer output of its own`);
  }
});

test("a frame written by hand that is still declared is refused as before, and nothing is recorded", async () => {
  const { root, canvasDir } = project(ONE_PAGE);
  const server = await standIn([note("c2", "account-hand")], () => declaredOf(canvasDir, false).map((one) => one.id));
  try {
    const out = await drain(root, ["--ids", "c2", "--removed", "--canvas-url", server.url]);
    assert.equal(out.code, 1);
    assert.match(out.stderr, /its frame account-hand is still declared\. Take it out of the declaration first/);
    assert.deepEqual(server.sent, []);
  } finally {
    await server.close();
  }
  assert.deepEqual(explorerIds(readOutput(canvasDir)), ["settings-account"]);
  assert.equal(existsSync(path.join(canvasDir, "generated", "main.removed.json")), false);
});

test("a canvas left with no screens says so and what can be done; a new empty canvas and one with screens say nothing", async () => {
  const { root, canvasDir } = project(ONE_PAGE);
  assert.deepEqual(emptyCanvasLines({ canvasDir, slug: "main", screens: [] }), [], "an empty canvas nothing was removed from is not this case");
  const server = await standIn([note("c9", "settings-account")], () => explorerIds(readOutput(canvasDir)));
  try {
    assert.equal((await drain(root, ["--ids", "c9", "--removed", "--canvas-url", server.url])).code, 0);
  } finally {
    await server.close();
  }
  const lines = emptyCanvasLines({ canvasDir, slug: "main", screens: [] });
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^the main canvas has no screens left: every screen the explorer found on it was removed on the reviewer's word \(design-canvas\/generated\/main\.removed\.json\)/);
  assert.match(lines[1], /explore other pages onto it: node .*snap\.mjs --canvas main --routes <other pages>$/);
  assert.match(lines[2], /once the reviewer has approved its notes, remove the canvas: node .*snap\.mjs --canvas main --remove-canvas \(.*nothing is deleted\)$/);
  assert.deepEqual(emptyCanvasLines({ canvasDir, slug: "main", screens: [{ id: "account-hand" }] }), [], "a canvas still showing a screen is not empty");
});

test("--remove-canvas sets aside a canvas once no note waits, keeping everything", async () => {
  const { canvasDir } = project({ ...ONE_PAGE, flows: [] });
  writeFileSync(path.join(canvasDir, "generated", "main.removed.json"), JSON.stringify({ removed: [{ id: "settings-account", route: "/settings/account", steps: [] }] }));
  mkdirSync(path.join(canvasDir, "project", "canvases"), { recursive: true });
  writeFileSync(path.join(canvasDir, "project", "canvases", "main.ts"), 'import explored from "../../generated/main.json";\nexport const MainCanvas = { flows: [...explored.flows] };\n');
  writeFileSync(path.join(canvasDir, "project", "flows.ts"), 'import { MainCanvas } from "./canvases/main";\nimport { OtherCanvas } from "./canvases/other";\n\nexport const CANVASES = {\n  main: MainCanvas,\n  other: OtherCanvas,\n};\n');
  mkdirSync(path.join(canvasDir, "comments"), { recursive: true });
  /* c9 asked for its screen to go and was marked so: closed with it, it waits for nobody. c8 is another note still on the canvas. */
  const removed = { id: "c9", screenId: "settings-account", note: "Remove this screen", removedAt: SENT, consumedAt: SENT };
  writeFileSync(path.join(canvasDir, "comments", "main.json"), JSON.stringify({ comments: [removed, { id: "c8", screenId: "settings-account", note: "Smaller" }] }));
  const now = new Date("2026-11-18T10:00:00.000Z");
  assert.match((await removeCanvas({ canvasDir, slug: "main", now })).error, /still holds the reviewer's note\(s\) c8, not yet approved/);
  /* c8 approved and gone from the file: the closed c9 does not hold the canvas. */
  writeFileSync(path.join(canvasDir, "comments", "main.json"), JSON.stringify({ comments: [removed] }));
  const out = await removeCanvas({ canvasDir, slug: "main", now });
  assert.equal(out.error, undefined);
  assert.equal(out.aside, path.join(canvasDir, "rounds", "retired-main-2026-11-18"));
  for (const kept of ["main.ts.retired", "shots/manifest.json", "comments.json", "generated/main.json", "generated/main.removed.json"])
    assert.ok(existsSync(path.join(out.aside, kept)), `${kept} is kept aside`);
  assert.equal(existsSync(path.join(canvasDir, "project", "canvases", "main.ts")), false);
  assert.equal(existsSync(path.join(canvasDir, "generated", "main.json")), false);
  const flows = readFileSync(path.join(canvasDir, "project", "flows.ts"), "utf8");
  assert.doesNotMatch(flows, /MainCanvas|main:/, "the canvas list no longer names it");
  assert.match(flows, /other: OtherCanvas/, "the other canvases stay");
});

test("--remove-canvas sets aside a canvas that still has screens: off the list, its declaration, pictures and records moved, nothing deleted", async () => {
  const { canvasDir } = project(ONE_PAGE);
  const own = (...parts) => path.join(canvasDir, ...parts);
  mkdirSync(own("project", "canvases"), { recursive: true });
  writeFileSync(own("project", "canvases", "trends-2.ts"), 'import explored from "../../generated/trends-2.json";\nexport const Trends2Canvas = { flows: [...explored.flows] };\n');
  writeFileSync(own("project", "flows.ts"), 'import { TrendsCanvas } from "./canvases/trends";\nimport { Trends2Canvas } from "./canvases/trends-2";\n\nexport const CANVASES = {\n  trends: TrendsCanvas,\n  "trends-2": Trends2Canvas,\n};\n');
  const files = {
    "generated/trends-2.json": "{}",
    "generated/trends-2.snap.json": "{}",
    "shots/trends-2/manifest.json": "{}",
    "shots/trends-2/home-trends--phone.webp": "picture",
    "rounds/trends-2/last-run.json": "{}",
    "rounds/_passed/trends-2/index.json": "{}",
    "evidence/trends-2/notes.json": "{}",
    "comments/trends-2.json": JSON.stringify({ comments: [] }),
  };
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(own(rel)), { recursive: true });
    writeFileSync(own(rel), text);
  }
  const out = await removeCanvas({ canvasDir, slug: "trends-2", now: new Date("2026-11-30T18:00:00.000Z") });
  assert.equal(out.error, undefined, out.error);
  assert.equal(out.aside, own("rounds", "retired-trends-2-2026-11-30"));
  for (const kept of ["trends-2.ts.retired", "shots/manifest.json", "shots/home-trends--phone.webp", "comments.json", "generated/trends-2.json", "generated/trends-2.snap.json", "rounds/last-run.json", "passed/index.json", "evidence/notes.json"])
    assert.ok(existsSync(path.join(out.aside, kept)), `${kept} is kept aside`);
  for (const rel of [...Object.keys(files), "project/canvases/trends-2.ts"]) assert.equal(existsSync(own(rel)), false, `${rel} left its place`);
  const flows = readFileSync(own("project", "flows.ts"), "utf8");
  assert.doesNotMatch(flows, /Trends2Canvas|"trends-2"/, "the canvas list no longer names it");
  assert.match(flows, /trends: TrendsCanvas/, "the other canvases stay");
  assert.equal(out.moved.length, 8, "the file, pictures, review, two generated records, run records, passed round and evidence");
  /* Run again, nothing of it is left to set aside. */
  assert.match((await removeCanvas({ canvasDir, slug: "trends-2" })).error, /there is no trends-2 canvas/);
  assert.match((await removeCanvas({ canvasDir, slug: "design-system" })).error, /not a canvas/);
});

test("--remove-canvas sets aside what a canvas left behind once it is already off the list", async () => {
  const { canvasDir } = project(ONE_PAGE);
  mkdirSync(path.join(canvasDir, "shots", "old"), { recursive: true });
  writeFileSync(path.join(canvasDir, "shots", "old", "a.webp"), "picture");
  writeFileSync(path.join(canvasDir, "generated", "old.json"), "{}");
  const out = await removeCanvas({ canvasDir, slug: "old", now: new Date("2026-11-30T18:00:00.000Z") });
  assert.equal(out.error, undefined, out.error);
  assert.ok(existsSync(path.join(out.aside, "shots", "a.webp")));
  assert.ok(existsSync(path.join(out.aside, "generated", "old.json")));
  assert.equal(existsSync(path.join(canvasDir, "shots", "old")), false);
});

test("a snap run that made no canvas and checked nothing is never called ready", () => {
  assert.deepEqual(snapVerdict({ results: [] }), { ready: false, line: "NOT READY: this run made no canvas and checked nothing (check: not run)" });
});
