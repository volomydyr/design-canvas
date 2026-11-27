/**
 * Two lines a real round met too late or in the wrong words:
 *   5. a file of the project's own in design-canvas/project/ is refused before a run starts (`startChecks`), with where it belongs
 *      (a pinned state's seed data in the states file, a declaration in project/canvases/, data in `network`, code an option draws
 *      in its option file, else a general line); the install check gives the same lines;
 *   6. frames photographed, or pages read, while the page still said it was loading are named as that, with how to retake them,
 *      never compared as two options alike or one picture in several states.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { loadingFrames, optionPanels, optionStateRepeats, stillLoadingLine } from "../check-canvas.mjs";
import { startChecks, strayProjectFiles } from "../snap-preflight.mjs";
import { judgeOptions } from "../visual-world.mjs";

const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const project = (files) => {
  const root = mkdtempSync(path.join(tmpdir(), "start-and-loading-"));
  made.push(root);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
};

test("5. a stray file in design-canvas/project/ is refused with where it belongs", () => {
  const root = project({
    "design-canvas/project/flows.ts": "export const CANVASES = {};\n",
    "design-canvas/project/states.ts": "export const STATES = {};\n",
    "design-canvas/project/video-editor-seed.ts": 'export const seed = () => localStorage.setItem("clips", "[]");\n',
    "design-canvas/project/editor-canvas.ts": "export const EDITOR: CanvasDeclaration = { title: 'Editor', flows: [] };\n",
    "design-canvas/project/answers.json": "{}\n",
    "design-canvas/project/timeline-card.tsx": "export default function Card() { return <div />; }\n",
    "design-canvas/project/notes.txt": "to do\n",
    "design-canvas/project/explore/main/map.json": "{}\n",
  });
  const lines = strayProjectFiles(path.join(root, "design-canvas", "project"));
  const of = (name) => lines.find((line) => line.startsWith(`project/${name} `)) ?? "";
  assert.equal(lines.length, 5, lines.join("\n"));
  assert.match(of("video-editor-seed.ts"), /is not one of the adapter files .* What a pinned state starts from \(its seed data, what it stores before the page opens\) belongs in project\/states\.ts, in that state's own setup, where the pin applies it\.$/);
  assert.match(of("editor-canvas.ts"), /A canvas's declaration belongs in project\/canvases\/<slug>\.ts, named once in flows\.ts\.$/);
  assert.match(of("answers.json"), /Data a frame answers with belongs in the declaration's `network`/);
  assert.match(of("timeline-card.tsx"), /Code an option draws belongs in its option file under project\/explore\/<slug>\/<question>\//);
  assert.match(of("notes.txt"), /Nothing else belongs here: move it into the app's own files, or delete it once nothing uses it\.$/);
});

test("5. the start checks name it with every other blocker, before anything runs", async () => {
  const root = project({
    "package.json": JSON.stringify({ name: "plain", private: true }),
    "index.html": "<main></main>\n",
    "design-canvas/settings.json": JSON.stringify({ stack: "plain" }),
    "design-canvas/project/flows.ts": "export const CANVASES = {};\n",
    "design-canvas/project/video-editor-seed.ts": 'export const seed = () => localStorage.setItem("clips", "[]");\n',
  });
  const start = await startChecks({ root, settings: { stack: "plain" }, serverMode: async () => ({ mode: "none" }), checkMemory: async () => ({}) });
  assert.ok(
    start.problems.some((line) => /^project\/video-editor-seed\.ts is not one of the adapter files .* belongs in project\/states\.ts/.test(line)),
    start.problems.join("\n"),
  );
});

test("6. option frames shot while the page still said it was loading are named as that, never as one picture in several states", () => {
  assert.equal(stillLoadingLine(["Editor", "Loading video…"]), "Loading video…");
  assert.equal(stillLoadingLine(["Editor", "Loading is fast here."]), null);
  const screens = ["default", "trimming", "exporting", "error"].flatMap((state) => ["1-card", "2-strip"].map((option) => ({ id: `editor-${option}-${state}`, route: `/design-canvas/explore/video/editor/${option}?state=${state}` })));
  /* The words of every frame hold the loading line; the picture of every frame shows it (`loading`, read as the picture is taken). */
  const shots = screens.map((screen) => ({ screenId: screen.id, file: `${screen.id}.png`, hash: "same", words: ["Editor", "Loading video…"], loading: "Loading video…" }));
  const maps = new Map([["video", { questions: [{ id: "editor", states: ["default", "trimming", "exporting", "error"].map((id) => ({ id, label: id })) }] }]]);
  const panels = optionPanels({ screens, shots, maps });
  assert.ok(panels.length === 1 && panels[0].frames.length === 8, JSON.stringify(panels));
  assert.ok(optionStateRepeats(panels).length > 0, "unsettled, the frames read as one picture in four states");
  const settled = loadingFrames(panels, { canvas: "video", command: (name) => `node skill/tool/${name}` });
  assert.equal(settled.lines.length, 1);
  assert.match(
    settled.lines[0],
    /^editor: editor-1-card-default, .* were captured while the page was still loading \("Loading video…"\), so they say nothing about the design yet: retake these frames \(node skill\/tool\/capture\.mjs --canvas video --only editor-1-card-default,.*\), once the page shows what it loads$/,
  );
  assert.deepEqual(optionStateRepeats(settled.panels), [], "and they are compared as nothing else");
  /* A state that is a loading state on purpose is no such frame. */
  const declared = optionPanels({ screens: screens.map((one) => ({ ...one, loading: true })), shots, maps });
  assert.deepEqual(loadingFrames(declared, { canvas: "video" }).lines, []);
  /* The picture wins: words that hold a loading line the picture does not show (no `loading` on the shot) flag nothing. */
  const fullPictures = optionPanels({ screens, shots: shots.map(({ loading, ...one }) => ({ ...one, hash: one.screenId })), maps });
  assert.deepEqual(loadingFrames(fullPictures, { canvas: "video" }).lines, []);
});

test("6. a page read while it still said it was loading is named as that, never as two options alike", async () => {
  const block = (text) => ({ text, size: 16, family: "Inter", color: "#111111", region: true });
  const read = (texts) => ({ background: "#ffffff", blocks: texts.map(block), boxes: [], icons: [], faults: [] });
  /* Drawn on the page as it was read (`loading`, `VISIBLE_LOADING`). */
  const loading = { ...read(["Editor", "Loading video…"]), loading: "Loading video…" };
  const blocks = (one) => one.blocks;
  const judged = await judgeOptions({
    screen: "Editor",
    kind: "new design",
    whole: true,
    today: { blocks: blocks(read(["Editor", "Timeline", "Clips"])), read: read(["Editor", "Timeline", "Clips"]) },
    options: [
      { n: 1, label: "Card", file: "/p/1-card.tsx", blocks: blocks(loading), read: loading },
      { n: 2, label: "Strip", file: "/p/2-strip.tsx", blocks: blocks(loading), read: loading },
    ],
    rel: (file) => file.replace("/p/", ""),
  });
  assert.deepEqual(judged.problems, [
    `1-card.tsx: Editor: option 1 (Card) was read while the page was still loading ("Loading video…"), so it says nothing about the design yet: run the round again once the page shows what it loads`,
    `2-strip.tsx: Editor: option 2 (Strip) was read while the page was still loading ("Loading video…"), so it says nothing about the design yet: run the round again once the page shows what it loads`,
  ]);
  /* The picture wins: a page whose words hold the line but whose read shows no mark is judged as a design. */
  const words = read(["Editor", "Loading video…", "Timeline", "Clips"]);
  const judgedWords = await judgeOptions({
    screen: "Editor",
    kind: "new design",
    whole: true,
    today: { blocks: blocks(read(["Editor", "Timeline", "Clips"])), read: read(["Editor", "Timeline", "Clips"]) },
    options: [{ n: 1, label: "Card", file: "/p/1-card.tsx", blocks: blocks(words), read: words }],
    rel: (file) => file.replace("/p/", ""),
  });
  assert.ok(!judgedWords.problems.some((line) => /still loading/.test(line)), judgedWords.problems.join("\n"));
});

/* ------------------------------------------------------------------ 5. both doors of a round */

test("5. both doors of a round list a stray project file at their start, before anything of the round begins", async () => {
  const { spawnSync } = await import("node:child_process");
  const { cpSync, existsSync, readdirSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const { withReferences, withPlans } = await import("./plan-fixture.mjs");
  const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const map = {
    canvas: "home",
    title: "Ledger",
    note: "One direction for the budget screen",
    round: 1,
    questions: [
      {
        id: "budget",
        surface: "Budget",
        title: "How Does the Plan Read?",
        note: "The month's plan",
        asked: "a different direction for the budget screen",
        cases: [],
        options: 1,
        device: "phone",
        viewport: { w: 390, h: 844 },
        today: { route: "/" },
        slot: "index.html:14",
        at: "css=#main.budget",
        reuse: [],
        states: [{ id: "default", label: "This Month", source: "app.js:43" }],
        plan: [{ answers: "The budget as one ledger" }],
      },
    ],
  };
  for (const [door, args] of [
    ["snap.mjs", ["--explore", "home"]],
    ["explore-round.mjs", ["--canvas", "home"]],
  ]) {
    const root = project({});
    cpSync(path.join(TOOL, "tests", "fixtures", "option-bypass", "app"), root, { recursive: true });
    writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "ledger", private: true }));
    mkdirSync(path.join(root, "design-canvas", "project", "explore", "home", "budget"), { recursive: true });
    writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ stack: "plain" }));
    writeFileSync(path.join(root, "design-canvas", "project", "explore", "home", "map.json"), JSON.stringify(withPlans(map, root), null, 2));
    withReferences(root, "home");
    writeFileSync(path.join(root, "design-canvas", "project", "explore", "home", "budget", "1-ledger.js"), 'export const option = { label: "Budget as one ledger", note: "One table" };\nexport const states = { default: ({ el }) => el };\n');
    writeFileSync(path.join(root, "design-canvas", "project", "video-editor-seed.ts"), 'export const seed = () => localStorage.setItem("clips", "[]");\n');
    const before = readdirSync(path.join(root, "design-canvas")).sort();
    const run = spawnSync(process.execPath, [path.join(TOOL, door), ...args, "--project", root], { cwd: root, encoding: "utf8", timeout: 120_000, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
    const said = `${run.stdout}\n${run.stderr}`;
    assert.notEqual(run.status, 0, `${door}: ${said}`);
    assert.match(said, /project\/video-editor-seed\.ts is not one of the adapter files .* belongs in project\/states\.ts/, `${door}: ${said}`);
    assert.doesNotMatch(said, /installing the canvas|checking the install|capturing/, `${door}: nothing of the round ran: ${said}`);
    /* The one thing written is the page's status line (rounds/<slug>/agent.json, written as any round's first act). */
    const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String) : []);
    /* The record that the reviewer has no references is the setup's own, written before the round. */
    const rounds = walk(path.join(root, "design-canvas", "rounds")).filter((one) => !["home", path.join("home", "agent.json"), "explore-home.references.json"].includes(one));
    assert.deepEqual(rounds, [], `${door}: the round wrote nothing`);
    assert.deepEqual(readdirSync(path.join(root, "design-canvas")).filter((one) => one !== "rounds").sort(), before.filter((one) => one !== "rounds"), `${door}: the round wrote nothing`);
    assert.ok(!existsSync(path.join(root, "design-canvas", "generated", "explore-home.json")), `${door}: no canvas generated`);
  }
});
