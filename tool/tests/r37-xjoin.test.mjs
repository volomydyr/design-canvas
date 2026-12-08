/**
 * Tests for the rule that an exploration never goes onto an existing canvas without the reviewer's yes, and that a run never
 * removes another canvas's pictures.
 *
 *   node --test tool/tests/r37-xjoin.test.mjs
 *
 * The fixture is the shape of a real case: a canvas "shopify" holds one frame of /products at rest, and its manifest still holds a
 * picture its declaration no longer names ("add-store"). A new exploration redesigns a panel on /products reached by two presses.
 *
 * What these tests prove:
 *   - The exploration keeps its own canvas: no refusal and no note (a panel behind presses is another surface than the page at
 *     rest); the same page at rest gets one note that names the canvas and never says to move the work.
 *   - `snap.mjs --explore shopify` is refused before it writes anything, and every file of that canvas is byte for byte unchanged.
 *   - A capture scoped with `--within` (the exploration round's capture) removes no picture of the canvas outside that scope.
 *   - `--join` is refused by the tool before `--ask-join`, and by the hook without a message the person typed after `--ask-join`;
 *     after their message it is let through, the yes is recorded, and the canvas may be joined. A hand write of the record is
 *     refused by the hook.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { joinApproved, joinNotes, joinProblems } from "../explore-map.mjs";
import { call, result, typed } from "./directions-fixture.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};

const project = () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "r37-xjoin-")));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "store", private: true }));
  write(root, "design-canvas/settings.json", JSON.stringify({ appUrl: "http://127.0.0.1:9" }));
  write(
    root,
    "design-canvas/project/canvases/shopify.ts",
    `export const ShopifyCanvas = { title: "Shopify", viewport: { w: 1280, h: 860 }, flows: [{ id: "publish", title: "Publish", edges: [], screens: [
  { id: "products", label: "Products", route: "/products" },
] }] };\n`,
  );
  write(root, "design-canvas/project/flows.ts", 'import { ShopifyCanvas } from "./canvases/shopify";\n\nexport const CANVASES = {\n  shopify: ShopifyCanvas,\n};\n');
  write(root, "design-canvas/shots/shopify/products.webp", "products picture");
  write(root, "design-canvas/shots/shopify/add-store.webp", "add-store picture");
  write(root, "design-canvas/shots/shopify/small/add-store.webp", "add-store small picture");
  write(
    root,
    "design-canvas/shots/shopify/manifest.json",
    `${JSON.stringify({ shots: [{ screenId: "products", file: "products.webp", url: "/products" }, { screenId: "add-store", file: "add-store.webp", url: "/products?add=1" }] })}\n`,
  );
  return root;
};

/** Every file of the shopify canvas (its declaration, the record that names it, its pictures), each with its hash. */
const canvasFiles = (root) => {
  const dc = path.join(root, "design-canvas");
  const files = ["project/canvases/shopify.ts", "project/flows.ts"];
  const walk = (dir) => {
    for (const one of readdirSync(path.join(dc, dir), { withFileTypes: true })) {
      const rel = path.join(dir, one.name);
      if (one.isDirectory()) walk(rel);
      else files.push(rel);
    }
  };
  walk("shots/shopify");
  return Object.fromEntries(files.sort().map((file) => [file, createHash("sha256").update(readFileSync(path.join(dc, file))).digest("hex")]));
};

const question = (id, today) => ({ id, surface: "Media", title: `${id}?`, note: "n", options: 1, asked: "a", plan: [{ answers: "a" }], today, standalone: true, states: [{ id: "default", label: "Default", new: true }], cases: [] });
const panel = { route: "/products", steps: [{ click: "Share Studio" }, { click: "Media" }] };
const mapOf = (slug, questions) => ({ canvas: slug, title: "Media", note: "n", questions });

test("a panel behind presses on a page another canvas shows keeps its own canvas; the page at rest gets one note and never a move", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const map = mapOf("automatic-media", [question("media", panel)]);
  assert.deepEqual(await joinProblems({ canvasDir, slug: "automatic-media", map }), []);
  assert.deepEqual(await joinNotes({ canvasDir, slug: "automatic-media", map }), [], "another surface on the same route is no reason to join");
  const rest = await joinNotes({ canvasDir, slug: "automatic-media", map: mapOf("automatic-media", [question("list", { route: "/products" })]) });
  assert.equal(rest.length, 1);
  assert.match(rest[0], /the shopify canvas\. This exploration stays on its own canvas "automatic-media"/);
  assert.match(rest[0], /--ask-join shopify\); it goes there only after their yes$/);
  assert.doesNotMatch(rest[0], /move|map\.json|snap\.mjs/);
});

test("snap --explore on the existing canvas is refused, and that canvas is byte for byte unchanged", () => {
  const root = project();
  write(root, "design-canvas/project/explore/shopify/map.json", JSON.stringify(mapOf("shopify", [question("media", panel)])));
  const before = canvasFiles(root);
  const snap = spawnSync(process.execPath, [path.join(TOOL, "snap.mjs"), "--explore", "shopify", "--project", root], { encoding: "utf8", timeout: 60_000 });
  assert.equal(snap.status, 1, snap.stderr);
  assert.match(snap.stderr, /would go on an existing canvas without the reviewer's yes/);
  assert.match(snap.stderr, /--ask-join shopify/);
  assert.deepEqual(canvasFiles(root), before);
  assert.ok(!existsSync(path.join(root, "design-canvas", "generated")), "nothing generated");
});

test("a capture scoped to an exploration's frames (--within) removes no picture of the canvas outside that scope", () => {
  const root = project();
  const before = canvasFiles(root);
  const run = spawnSync(process.execPath, [path.join(TOOL, "capture.mjs"), "--canvas", "shopify", "--url", "http://127.0.0.1:9", "--within", "media-1-segmented", "--project", root], {
    cwd: root,
    encoding: "utf8",
    timeout: 120_000,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stdout, /no longer declared and removed/);
  assert.deepEqual(canvasFiles(root), before);
});

test("--join needs the question first and the person's message after it; a hand-written record is refused", () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const map = (...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "automatic-media", ...args, "--project", root], { encoding: "utf8" });
  const refused = map("--join", "shopify");
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /never asked about the shopify canvas/);
  assert.equal(joinApproved(canvasDir, "shopify"), false);

  const asked = map("--ask-join", "shopify");
  assert.equal(asked.status, 0, asked.stderr);
  assert.match(asked.stdout, /existing shopify canvas/);

  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "r37-xjoin-t-")));
  made.push(dir);
  const transcript = (lines) => {
    const file = path.join(dir, `t-${Math.random().toString(36).slice(2)}.jsonl`);
    writeFileSync(file, `${lines.join("\n")}\n`);
    return file;
  };
  const askCommand = `node ${path.join(TOOL, "explore-map.mjs")} --canvas automatic-media --ask-join shopify`;
  const joinCommand = `node ${path.join(TOOL, "explore-map.mjs")} --canvas automatic-media --join shopify`;
  const hook = (file, command, tool = "Bash") =>
    spawnSync(process.execPath, [path.join(TOOL, "hook.mjs"), "--project", root], {
      cwd: root,
      encoding: "utf8",
      input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: tool, tool_input: tool === "Bash" ? { command } : { file_path: command, content: "{}" }, cwd: root, transcript_path: file }),
    });
  const loaded = JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: `Base directory for this skill: ${path.dirname(TOOL)}\n\n# Design canvas` }] } });
  const reason = (out) => (out.stdout ? (JSON.parse(out.stdout).hookSpecificOutput?.permissionDecisionReason ?? null) : null);

  assert.match(reason(hook(transcript([loaded, typed("explore the media panel")]), joinCommand)) ?? "", /joined only on the reviewer's yes: run .*--ask-join shopify/, "never asked");
  assert.match(reason(hook(transcript([loaded, typed("explore the media panel"), call(askCommand), result()]), joinCommand)) ?? "", /has not answered since they were asked about the shopify canvas/, "asked, no answer yet");
  assert.match(reason(hook(path.join(dir, "missing.jsonl"), joinCommand)) ?? "", /refused/, "a transcript that cannot be read refuses");
  assert.equal(reason(hook(transcript([loaded, call(askCommand), result(), typed("yes, put it there")]), joinCommand)), null, "their answer after the question");
  /* The record is written only by the tool. */
  assert.match(reason(hook(transcript([loaded]), path.join(canvasDir, "rounds", "join-shopify.json"), "Write")) ?? "", /written only by explore-map\.mjs/);
  assert.match(reason(hook(transcript([loaded]), `echo '{}' > design-canvas/rounds/join-shopify.json`)) ?? "", /written only by explore-map\.mjs/);

  const joined = map("--join", "shopify");
  assert.equal(joined.status, 0, joined.stderr);
  assert.equal(joinApproved(canvasDir, "shopify"), true);
  /* A new question cancels the earlier yes. */
  map("--ask-join", "shopify");
  assert.equal(joinApproved(canvasDir, "shopify"), false);
});

test("with the reviewer's yes recorded, the existing canvas passes the join check", async () => {
  const root = project();
  const canvasDir = path.join(root, "design-canvas");
  const map = mapOf("shopify", [question("media", panel)]);
  assert.equal((await joinProblems({ canvasDir, slug: "shopify", map })).length, 1);
  const run = (...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "automatic-media", ...args, "--project", root], { encoding: "utf8" });
  assert.equal(run("--ask-join", "shopify").status, 0);
  assert.equal(run("--join", "shopify").status, 0);
  assert.deepEqual(await joinProblems({ canvasDir, slug: "shopify", map }), []);
});
