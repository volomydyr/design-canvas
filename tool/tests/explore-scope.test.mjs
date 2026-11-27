/**
 * What an exploration's own lines and an exploration round leave alone: the frames a canvas groups.
 *
 *   node --test tool/tests/explore-scope.test.mjs
 *
 * 1. The change stamp a capture selects by reads a file without its local lines (`design-canvas:local`, one line or a
 *    `begin` ... `end` block): placing or removing a question's slot lines retakes no frame that asks for no option, in the
 *    capture's own selection (`capture.mjs --plan`) and in the recapture plan (`staleFrames`).
 * 2. A capture told its scope (`--within <ids>`, which an exploration round passes) selects from those frames only, the frames
 *    a previous run left owed included, and every capture an exploration round starts passes that scope.
 *
 * No browser: `--plan` stops before one starts.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { filesReachedFrom } from "../closure.mjs";
import { sourceStamp } from "../pin-stamp.mjs";
import { declStamp, staleFrames } from "../recapture.mjs";
import { slotlessText } from "../steps.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* Written in pieces, so this file carries no marker or slot line of its own. */
const LOCAL = "design-canvas" + ":local";
const SLOT = "Canvas" + "Slot";

const CARD = ["export const Card = ({ items }) => (", "  <section>", "    <div className=\"card\">A card</div>", "  </section>", ");", ""].join("\n");
const PAGE = [
  'import { Card } from "../../components/card";',
  "export default function Page() {",
  "  const total = 3;",
  "  const label =",
  "    <span>Total</span>;",
  "  return (",
  "    <div>{label}{total}</div>",
  "  );",
  "}",
  "",
].join("\n");

/** The card with a question's slot placed the way SKILL.md writes one: the import, the opening line with props, the closing line. */
const slottedCard = (closing = `    </${SLOT}>{/* ${LOCAL} */}`) =>
  [
    `import { ${SLOT} } from "../design-canvas/project/canvas-slot"; // ${LOCAL}`,
    "export const Card = ({ items }) => (",
    "  <section>",
    `    <${SLOT} name="tasks/card" props={{ first: items[0]?.id }}>{/* ${LOCAL} */}`,
    "      <div className=\"card\">A card</div>",
    closing,
    "  </section>",
    ");",
    "",
  ].join("\n");

/**
 * The page with two outermost slotted elements: one after `=` that ended its statement with `;` (the `;` first moved to a line of
 * its own), and one after `return (`. Both closing lines take the `// ...` form.
 */
const slottedPage = [
  'import { Card } from "../../components/card";',
  `import { ${SLOT} } from "../../design-canvas/project/canvas-slot"; // ${LOCAL}`,
  "export default function Page() {",
  "  const total = 3;",
  "  const label =",
  `    <${SLOT} name="tasks/label">{/* ${LOCAL} */}`,
  "      <span>Total</span>",
  `    </${SLOT}> // ${LOCAL}`,
  "    ;",
  "  return (",
  `    <${SLOT} name="tasks/total" props={{ total }}>{/* ${LOCAL} */}`,
  "      <div>{label}{total}</div>",
  `    </${SLOT}> // ${LOCAL}`,
  "  );",
  "}",
  "",
].join("\n");

/** A review-only block: what the overlay keeps out of a commit, never part of the product. */
const withBlock = (text) =>
  text.replace("export default function Page() {", [`// ${LOCAL} begin`, "const pinned = typeof window !== \"undefined\";", `// ${LOCAL} end`, "export default function Page() {"].join("\n"));

function scratch() {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-explore-scope-"));
  made.push(root);
  return root;
}
function write(root, rel, text) {
  const at = path.join(root, rel);
  mkdirSync(path.dirname(at), { recursive: true });
  writeFileSync(at, text);
}

const hash16 = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** A shot stamped as the capture stamps a file with no local lines (where the old and the new stamp agree). */
function stampFor(root, screen, declaration) {
  const sources = {};
  const slotless = {};
  for (const rel of filesReachedFrom(screen.source, root)) {
    sources[rel] = sourceStamp(root, rel);
    if (/\.(tsx?|jsx?)$/.test(rel)) slotless[rel] = hash16(slotlessText(readFileSync(path.join(root, rel), "utf8")));
  }
  return { decl: declStamp(screen, declaration), sources, slotless };
}

const frame = (id, url, source, view = "flow", extra = {}) => ({ id, label: id, route: url.split("?")[0], url, source, view, expect: ["A card"], network: [], ...extra });

/**
 * A joined canvas: grouped frames of the product beside an exploration's frames (its option and its Today), every one pictured
 * and stamped as the files stand now. Returns the project and a `plan(args)` that runs the capture's selection.
 */
function joinedCanvas({ gates = false } = {}) {
  const root = scratch();
  write(root, "package.json", "{}\n");
  write(root, "components/card.tsx", CARD);
  write(root, "app/tasks/page.tsx", PAGE);
  const screens = [
    frame("tasks-home", "/tasks", ["app/tasks/page.tsx"]),
    frame("tasks-card", "/tasks?tab=card", ["components/card.tsx"]),
    frame("card-today", "/tasks", ["app/tasks/page.tsx"], "reference"),
    frame("card-a", "/tasks?explore=tasks/card/a&state=default", ["components/card.tsx"], "exploration"),
  ];
  const declaration = { viewport: { w: 1200, h: 800 }, screens, network: [], explorations: [{ id: "card", screens: [{ id: "card-a", redesigns: "card-today" }] }], successors: {} };
  const screensFile = path.join(root, "screens.json");
  writeFileSync(screensFile, JSON.stringify(declaration));
  const shots = screens.map((screen) => ({ screenId: screen.id, file: `${screen.id}.webp`, claims: [], stable: true, controls: [], stamp: stampFor(root, screen, declaration) }));
  write(root, "design-canvas/shots/tasks/manifest.json", JSON.stringify({ shots }));
  if (gates) write(root, ".claude/settings.local.json", JSON.stringify({ hooks: { PostToolUse: [{ hooks: [{ command: "node /skill/tool/hook.mjs" }] }] } }));
  const plan = (args = [], env = {}) => {
    const run = spawnSync(
      process.execPath,
      [path.join(TOOL, "capture.mjs"), "--canvas", "tasks", "--screens-file", screensFile, "--url", "http://127.0.0.1:9", "--plan", ...args, "--project", root],
      { cwd: root, encoding: "utf8", env: { ...process.env, CLAUDECODE: gates ? "1" : "", ...env } },
    );
    const line = run.stdout.split("\n").find((one) => one.startsWith("plan: "));
    assert.ok(line !== undefined, `capture --plan printed no plan (exit ${run.status}):\n${run.stdout}\n${run.stderr}`);
    return line.slice("plan: ".length).split(",").filter(Boolean);
  };
  return { root, screens, shots, plan };
}

const skip = NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : {};

/* ------------------------------------------------------------------ 1. the stamp reads no local line */

test("placing a question's slot lines, in every form SKILL.md writes them, retakes only the frames that ask for an option", skip, () => {
  const { root, plan } = joinedCanvas();
  assert.deepEqual(plan(), [], "nothing changed yet");
  /* An inner slot (closing line `{/* ... *\/}`), an outermost one (closing line `// ...`, its `;` moved to a line of its own), and a
     review-only block: all of it local, none of it drawn on a frame that asks for no option. */
  write(root, "components/card.tsx", slottedCard());
  write(root, "app/tasks/page.tsx", withBlock(slottedPage));
  assert.deepEqual(plan(), ["card-a"]);
  /* The outermost form of a closing line on the card too. */
  write(root, "components/card.tsx", slottedCard(`    </${SLOT}> // ${LOCAL}`));
  assert.deepEqual(plan(), ["card-a"]);
  /* Removing the slot lines again is no change either. */
  write(root, "components/card.tsx", CARD);
  write(root, "app/tasks/page.tsx", PAGE);
  assert.deepEqual(plan(), []);
  /* A product line in the same file is a change to every frame that draws it. */
  write(root, "components/card.tsx", slottedCard().replace("A card", "A new card"));
  assert.deepEqual(plan(), ["tasks-home", "tasks-card", "card-today", "card-a"]);
});

test("the recapture plan reads the same stamp: slot lines put no frame out of date that asks for no option", () => {
  const { root, screens, shots } = joinedCanvas();
  const frames = screens.map(({ id, url }) => ({ id, url }));
  const hashOf = (rel) => sourceStamp(root, rel);
  const stale = () => staleFrames({ frames, shots, hashOf, root }).stale.map((one) => one.id);
  assert.deepEqual(stale(), []);
  write(root, "components/card.tsx", slottedCard(`    </${SLOT}> // ${LOCAL}`));
  write(root, "app/tasks/page.tsx", withBlock(slottedPage));
  assert.deepEqual(stale(), ["card-a"]);
  write(root, "components/card.tsx", CARD.replace("A card", "A new card"));
  assert.deepEqual(stale(), ["tasks-home", "tasks-card", "card-today", "card-a"]);
});

/* ------------------------------------------------------------------ 2. an exploration round's capture stays in its scope */

test("a capture told its scope selects only from it: the canvas's grouped frames are neither changed frames nor owed ones", skip, () => {
  const { root, plan } = joinedCanvas({ gates: true });
  /* A product change every frame draws, and grouped frames a previous run left failed. */
  write(root, "components/card.tsx", CARD.replace("A card", "A new card"));
  write(root, "app/tasks/page.tsx", PAGE.replace("const total = 3", "const total = 4"));
  write(root, "design-canvas/rounds/tasks/last-run.json", JSON.stringify({ at: "2026-01-01T00:00:00.000Z", failed: ["tasks-home", "card-a"] }));
  const scope = ["--within", "card-a,card-today"];
  assert.deepEqual(plan(scope), ["card-a", "card-today"], "the owed grouped frame stays owed for the canvas's own run");
  assert.deepEqual(plan([...scope, "--all"]), ["card-a", "card-today"]);
  assert.deepEqual(plan(["--only", "card-a", ...scope]), ["card-a"]);
  /* Without a scope, the canvas's own run takes everything that changed, the owed frame first. */
  assert.deepEqual(plan(), ["tasks-home", "card-a", "tasks-card", "card-today"]);
  assert.deepEqual(JSON.parse(readFileSync(path.join(root, "design-canvas/rounds/tasks/last-run.json"), "utf8")).failed, ["tasks-home", "card-a"], "a plan records nothing");
});

test("every capture an exploration round starts passes the round's own frames as its scope", () => {
  const source = readFileSync(path.join(TOOL, "explore-round.mjs"), "utf8");
  const calls = source.split("\n").filter((line) => line.includes('tool("capture.mjs")'));
  assert.ok(calls.length >= 3, `the round's capture calls: ${calls.length}`);
  for (const call of calls) assert.match(call, /\.\.\.within\b/, `a capture call without the round's scope:\n${call.trim()}`);
  assert.match(source, /const within = \["--within", \[\.\.\.declared\]\.join\(","\)\]/);
});
