/**
 * A loading screen the reading used to miss is held, retaken or named, never passed as a good picture (`VISIBLE_LOADING`,
 * `FLAT_SHARE`, `nearlyEmpty` in shoot.mjs; `holdWhileLoading` and the single retake in capture.mjs; `emptyFrames` in
 * check-canvas.mjs):
 *   - a full-screen overlay that ignores the pointer, over a player, with a spinner and "Loading video…" written as three text
 *     nodes, for three seconds before the real screen: the frame is held and photographed loaded;
 *   - the same overlay that never goes, and the line inside a component's shadow root: each is taken alone twice more, then fails by
 *     name, nothing written, on the run's failed record with its line;
 *   - a loading screen with no words the reader knows (a spinner and "Preparing your video"), beside a full frame of the same page:
 *     fails the same way, while a finished but sparse screen (a heading, a sentence and a button) of the same page passes;
 *   - a server that answers the loading page for the first two tries and the real page on the third ends with the real picture;
 *   - two states served the same page that never changes (a full "Compiling" screen, no mark, not empty) are the same bytes: both
 *     are taken again and both fail by name.
 *
 * Runs the real `capture.mjs` in a scratch project against a small server of its own. Needs Playwright and esbuild, which a
 * project carries and the skill does not: point CANVAS_TEST_PROJECT at a project that has both (only its node_modules is used).
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/capture-loading-slip.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { readRun } from "../capture-gates.mjs";
import { emptyFrames } from "../check-canvas.mjs";
import { INK_MAX, inkOf } from "../shoot.mjs";
import { toolArgs } from "./skill-tools.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
const servers = [];
after(() => {
  for (const one of servers) one.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const STYLE =
  "body{margin:0;font:16px sans-serif;background:#f4f4f5;color:#18181b}" +
  "header{height:56px;background:#18181b;color:#fafafa;display:flex;align-items:center;padding:0 24px}" +
  "#player{position:fixed;left:0;right:0;top:56px;bottom:160px;background:#27272a}" +
  "footer{position:fixed;left:0;right:0;bottom:0;height:160px;background:#e4e4e7;display:flex;gap:8px;padding:24px;box-sizing:border-box}" +
  "footer i{flex:1;border-radius:6px}" +
  ".overlay{position:fixed;inset:0;background:#18181b;color:#e4e4e7;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;pointer-events:none}" +
  ".spin{width:32px;height:32px;border-radius:50%;border:3px solid #3f3f46;border-top-color:#a1a1aa;animation:spin 1s linear infinite}" +
  "@keyframes spin{to{transform:rotate(360deg)}}";
const page = (body, script = "") => `<!doctype html><html><head><meta charset='utf-8'><title>Video</title><style>${STYLE}</style></head><body>${body}${script ? `<script>${script}</script>` : ""}</body></html>`;
/* The finished editor: a header, the player, a list of clips and a colored timeline (enough drawn to clear the blank-page floor). */
const CLIPS = Array.from({ length: 14 }, (_, k) => `<div>Clip ${k + 1}, ${k + 2} seconds, ${["intro", "interview", "street", "outro"][k % 4]}</div>`).join("");
const EDITOR =
  "<header>Export video</header><div id='player'></div>" +
  `<aside style='position:fixed;right:0;top:56px;bottom:160px;width:240px;background:#fafafa;padding:16px;box-sizing:border-box;font-size:13px;line-height:22px'>${CLIPS}</aside>` +
  "<footer><i style='background:#2563eb'></i><i style='background:#16a34a'></i><i style='background:#db2777'></i><i style='background:#ea580c'></i></footer>" +
  "<p style='position:fixed;top:72px;left:24px;margin:0;color:#e4e4e7'>Timeline ready, three clips</p>";
/* The overlay as a framework writes it: a spinner, and the line as three text nodes ("Loading ", "video", "…"). */
const OVERLAY = "var o=document.createElement('div');o.className='overlay';o.id='overlay';var s=document.createElement('div');s.className='spin';var p=document.createElement('p');p.append('Loading ','video','…');o.append(s,p);document.body.append(o);";
const STATES = {
  full: page(EDITOR),
  /* Its real screen names its own clips: two states drawing the same bytes would be refused as one loading screen. */
  slow: page(EDITOR.replace("three clips", "two clips"), `${OVERLAY}setTimeout(function(){document.getElementById('overlay').remove();},3000);`),
  stuck: page(EDITOR, OVERLAY),
  shadow: page(
    EDITOR,
    "var h=document.createElement('div');h.className='overlay';document.body.append(h);var r=h.attachShadow({mode:'open'});r.innerHTML=\"<div style='width:32px;height:32px;border-radius:50%;border:3px solid #3f3f46'></div><p style='color:#e4e4e7'>Loading video…</p>\";",
  ),
  blank: page("<div class='overlay'><canvas width='32' height='32' id='c'></canvas><p>Preparing your video</p></div>", "var c=document.getElementById('c').getContext('2d');c.strokeStyle='#a1a1aa';c.lineWidth=3;c.beginPath();c.arc(16,16,12,0,4);c.stroke();"),
  compiling: page(EDITOR.replace("Timeline ready, three clips", "Compiling the editor")),
  empty: page(
    "<main style='display:flex;flex-direction:column;align-items:center;padding-top:200px;gap:12px;background:#fff;min-height:100vh'>" +
      "<h1 style='margin:0;font-size:24px'>No clips in this video yet</h1><p style='margin:0;color:#52525b'>Add a clip to start editing</p>" +
      "<button style='height:44px;padding:0 24px;border:0;border-radius:8px;background:#0d9488;color:#fff;font-size:16px'>Add clip</button></main>",
  ),
};

let flakyLoads = 0;
async function fixture() {
  flakyLoads = 0;
  const server = http.createServer((request, response) => {
    let state = new URL(request.url, "http://x").searchParams.get("state") ?? "full";
    /* The capture's route warm-up opens the page once before the tries, so the third try is its fourth load. */
    if (state === "flaky") state = (flakyLoads += 1) > 3 ? "full" : "stuck";
    if (state.startsWith("compiling")) state = "compiling";
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(STATES[state] ?? STATES.full);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}

function project(screens) {
  const dir = mkdtempSync(path.join(tmpdir(), "capture-loading-slip-"));
  made.push(dir);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(dir, "node_modules"));
  mkdirSync(path.join(dir, "design-canvas", "project"), { recursive: true });
  const declaration = { title: "Video", note: "Frames of a video editor.", viewport: { w: 1024, h: 700 }, frameScale: 0.8, flows: [{ id: "video", title: "Video", note: "Frames", screens, edges: [] }] };
  writeFileSync(path.join(dir, "design-canvas", "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ video: declaration }, null, 2)};\n`);
  return dir;
}
const screen = (id, state) => ({ id, label: id, note: "A frame", route: `/editor?state=${state}`, kind: "Video", expect: ["video"], oneViewport: true });

function capture(dir, url, lanes) {
  return new Promise((resolve) => {
    let out = "";
    const started = Date.now();
    const child = spawn(process.execPath, toolArgs("capture.mjs", dir, ["--canvas", "video", "--url", url, "--no-login-check", "--lanes", String(lanes), "--delta-out", path.join(dir, "delta")]), { cwd: dir });
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out, seconds: (Date.now() - started) / 1000 }));
  });
}
const shotsOf = (dir) => JSON.parse(readFileSync(path.join(dir, "design-canvas", "shots", "video", "manifest.json"), "utf8")).shots;
const summed = (out) => /time in frames, summed: .*/.exec(out)?.[0] ?? "";
const loadingTime = (out) => Number(/loading ([\d.]+)s/.exec(summed(out))?.[1] ?? 0);
const linesOf = (out, pattern) => out.split("\n").filter((line) => pattern.test(line));
const skip = PROJECT ? false : "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test";

test("an overlay that ignores the pointer, with its line in three text nodes, is held until the real screen shows", { skip, timeout: 300_000 }, async () => {
  const url = await fixture();
  const dir = project([screen("editor-full", "full"), screen("editor-slow", "slow")]);
  const run = await capture(dir, url, 2);
  console.log(`capture-loading-slip, slow: ${run.seconds.toFixed(1)} s in all; ${summed(run.out)}`);
  const slow = shotsOf(dir).find((one) => one.screenId === "editor-slow");
  assert.ok(slow, run.out.slice(-3000));
  assert.match((slow.words ?? []).join("\n"), /Timeline ready, two clips/, "photographed loaded");
  assert.doesNotMatch((slow.words ?? []).join("\n"), /Loading video/);
  assert.equal(slow.loading, undefined);
  assert.ok(inkOf(slow) > INK_MAX, `its picture is not nearly empty: ${inkOf(slow)}`);
  assert.ok(loadingTime(run.out) >= 1.5, `the hold waited for the overlay: ${summed(run.out)}`);
  assert.deepEqual(linesOf(run.out, /taken again alone after this batch/), [], "no retake was needed");
});

const failedOf = (dir) => readRun(path.join(dir, "design-canvas"), "video").failed;

test("an overlay that never goes, and a line inside a shadow root, fail by name after three tries and are not written", { skip, timeout: 400_000 }, async () => {
  const url = await fixture();
  const dir = project([screen("editor-stuck", "stuck"), screen("editor-shadow", "shadow")]);
  const run = await capture(dir, url, 2);
  console.log(`capture-loading-slip, stuck: ${run.seconds.toFixed(1)} s in all; ${summed(run.out)}`);
  for (const id of ["editor-stuck", "editor-shadow"]) {
    assert.equal(linesOf(run.out, new RegExp(`^hold ${id} .*still showing "Loading video…" when photographed, taken again alone after this batch`)).length, 1, run.out.slice(-3000));
    assert.equal(linesOf(run.out, new RegExp(`^FAIL ${id} +never finished loading in 3 tries, no picture written`)).length, 1, run.out.slice(-3000));
    assert.match(run.out, new RegExp(`- ${id}: never finished loading in 3 tries: on the last one it was still showing "Loading video…" when photographed, so no picture was written`));
    assert.equal(shotsOf(dir).find((one) => one.screenId === id), undefined, `${id} is not written`);
    assert.ok(failedOf(dir).includes(id), `${id} is on the failed record`);
  }
  assert.match(run.out, /2 frame\(s\) never finished loading and were not written: .*take exactly these again: .*--canvas video --only (editor-stuck,editor-shadow|editor-shadow,editor-stuck)/);
});

test("a loading screen with no words the reader knows fails by name; a finished sparse screen of the same page passes", { skip, timeout: 400_000 }, async () => {
  const url = await fixture();
  const screens = [screen("editor-full", "full"), screen("editor-blank", "blank"), screen("editor-empty", "empty")];
  const dir = project(screens);
  /* One lane, so the full frame of the page is photographed before the others are judged against it. */
  const run = await capture(dir, url, 1);
  console.log(`capture-loading-slip, blank: ${run.seconds.toFixed(1)} s in all; ${summed(run.out)}`);
  const shots = shotsOf(dir);
  const of = (id) => shots.find((one) => one.screenId === id);
  assert.equal(
    linesOf(run.out, /^hold editor-blank .*came out nearly empty \(almost one flat color\) while editor-full, another frame of the same page, is not, taken again alone after this batch/).length,
    1,
    run.out.slice(-3000),
  );
  assert.equal(linesOf(run.out, /^FAIL editor-blank +never finished loading in 3 tries/).length, 1, run.out.slice(-3000));
  assert.equal(of("editor-blank"), undefined, "the blank frame is not written");
  assert.ok(of("editor-empty") && of("editor-full"), run.out.slice(-3000));
  assert.ok(inkOf(of("editor-empty")) > INK_MAX, `the finished sparse frame draws more: ${inkOf(of("editor-empty"))}`);
  assert.ok(inkOf(of("editor-full")) > INK_MAX);
  assert.deepEqual(linesOf(run.out, /^(hold|FAIL) editor-(empty|full) /), [], "the finished frames are not held back");
  assert.deepEqual(failedOf(dir), ["editor-blank"]);
  assert.deepEqual(emptyFrames({ screens, shots, canvas: "video" }), [], "nothing unloaded was written for the check to name");
});

test("a server that answers the loading page for two tries and the real page on the third ends with the real picture", { skip, timeout: 400_000 }, async () => {
  const url = await fixture();
  const dir = project([screen("editor-flaky", "flaky")]);
  const run = await capture(dir, url, 1);
  console.log(`capture-loading-slip, flaky: ${run.seconds.toFixed(1)} s in all; ${summed(run.out)}`);
  assert.equal(linesOf(run.out, /^hold editor-flaky .*taken again alone after this batch/).length, 1, run.out.slice(-3000));
  assert.equal(linesOf(run.out, /^hold editor-flaky .*\(try 2\), taken a last time alone after a longer wait/).length, 1, run.out.slice(-3000));
  const flaky = shotsOf(dir).find((one) => one.screenId === "editor-flaky");
  assert.ok(flaky, run.out.slice(-3000));
  assert.match((flaky.words ?? []).join("\n"), /Timeline ready, three clips/, "the real picture is written");
  assert.equal(flaky.loading, undefined);
  assert.doesNotMatch(run.out, /never finished loading/);
  assert.deepEqual(failedOf(dir), []);
});

test("two states served the same page that never changes are the same bytes: both are taken again and both fail by name", { skip, timeout: 400_000 }, async () => {
  const url = await fixture();
  /* Two pages of different paths, each served the same screen: a query alone (`?state=`) is no other state of a plain page. */
  const dir = project([{ ...screen("editor-compiling-a", "compiling"), route: "/editor-a?state=compiling" }, { ...screen("editor-compiling-b", "compiling"), route: "/editor-b?state=compiling" }]);
  const run = await capture(dir, url, 1);
  console.log(`capture-loading-slip, compiling: ${run.seconds.toFixed(1)} s in all; ${summed(run.out)}`);
  assert.equal(linesOf(run.out, /^hold editor-compiling-b .*came out byte-identical to editor-compiling-a, a frame of another state or page, taken again alone after this batch/).length, 1, run.out.slice(-3000));
  assert.equal(linesOf(run.out, /^hold editor-compiling-a .*its picture is the same as editor-compiling-b's, so it is taken again alone too/).length >= 1, true, run.out.slice(-3000));
  for (const id of ["editor-compiling-a", "editor-compiling-b"]) {
    assert.equal(linesOf(run.out, new RegExp(`^FAIL ${id} +never finished loading`)).length, 1, run.out.slice(-3000));
    assert.equal(shotsOf(dir).find((one) => one.screenId === id), undefined, `${id} is not written`);
  }
  assert.match(run.out, /name the frame it repeats with `repeats`/);
});
