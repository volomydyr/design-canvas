/**
 * The quality floor in a real browser (craft-check.mjs `checkFrames` with `quality: true`, and `--frames ... --quality`): small
 * option pages served from this test, opened at a phone's size, measured as drawn. Starts Chromium; at most one page at a time.
 *
 *   node --test tool/tests/option-quality.browser.test.mjs
 *
 * What these tests prove:
 *   - Low contrast words are refused with both colors and the ratio; without --quality the same words are only a note.
 *   - Words on a picture are judged from the page's pixels: pale words on a pale picture are refused.
 *   - Gradient text is refused.
 *   - An emoji drawn as an icon is refused.
 *   - A pale icon in a button is refused (WCAG 1.4.11).
 *   - A gradient band is refused when the direction's references are known and name no gradient.
 *   - A clean page passes with nothing refused.
 *   - Pale words and a pale icon under an open sheet's dim layer, and words outside an open dialog, are not measured; the sheet's
 *     own pale words are.
 *   - The command line: `--frames <in> <out> --quality` writes the refusals into the results.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { checkFrames } from "../craft-check.mjs";
import { WORK } from "./explore-start-helpers.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const HEAD = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>
body { margin: 0; font: 16px/1.4 Helvetica, sans-serif; color: #1d1d1f; background: #fff; }
button { min-width: 48px; min-height: 48px; font: inherit; }
</style></head><body>`;
/* A pale picture, drawn as an svg data address so nothing is fetched. */
const PALE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#e8e8e8"/></svg>')}`;
const PAGES = {
  "/low": `${HEAD}<main style="background: #22c55e; padding: 24px"><p class="amount" style="font-size: 64px; font-weight: 700; color: #15803d; margin: 0">$0</p></main></body></html>`,
  "/photo": `${HEAD}<div class="hero" style="background-image: url('${PALE}'); background-size: cover; height: 120px; padding: 16px"><p class="caption" style="color: #ffffff; margin: 0">Holiday fund</p></div></body></html>`,
  "/gradient-text": `${HEAD}<h1 class="hero" style="margin: 16px; font-size: 32px; background: linear-gradient(90deg, #7c3aed, #c026d3); -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent">Save more</h1></body></html>`,
  "/emoji": `${HEAD}<p style="margin: 16px">Groceries</p><button class="add" style="margin: 16px">🛒</button></body></html>`,
  "/icon": `${HEAD}<button class="gear" aria-label="Settings" style="margin: 16px; background: #fff; border: 0"><svg width="24" height="24" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" fill="#dddddd"/></svg></button></body></html>`,
  "/band": `${HEAD}<div class="card" style="margin: 16px; height: 120px; background: linear-gradient(#1e3a8a, #7c3aed); color: #fff; padding: 16px">Balance</div></body></html>`,
  "/sheet": `${HEAD}<p class="under" style="margin: 16px; color: #bbbbbb">4 days left</p>
<button class="gear-under" aria-label="Settings" style="margin: 16px; background: #fff; border: 0"><svg width="24" height="24" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" fill="#dddddd"/></svg></button>
<div class="dim" style="position: fixed; inset: 0; background: rgba(0, 0, 0, 0.5)"></div>
<div class="sheet" style="position: fixed; left: 0; right: 0; bottom: 0; height: 400px; background: #fff; padding: 16px"><p class="in-sheet" style="color: #aaaaaa">Note</p></div></body></html>`,
  "/dialog": `${HEAD}<p class="behind" style="margin: 16px; color: #bbbbbb">Behind the dialog</p>
<div role="dialog" aria-modal="true" style="margin: 16px; padding: 16px; border: 1px solid #ccc"><p class="inside" style="color: #1d1d1f">Delete this category?</p></div></body></html>`,
  "/clean": `${HEAD}<main style="padding: 16px"><h1 style="margin: 0; font-size: 28px">Budget</h1><p style="color: #3a3a3c">Left this month</p>
<button aria-label="Close" style="background: #fff; border: 0"><svg width="24" height="24" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" fill="#1d1d1f"/></svg></button></main></body></html>`,
};

let server;
let base;
let work;
before(async () => {
  server = createServer((request, response) => {
    const page = PAGES[new URL(request.url, "http://x").pathname];
    if (!page) return void response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${server.address().port}`;
  mkdirSync(WORK, { recursive: true });
  work = mkdtempSync(path.join(WORK, "option-quality-"));
  /* A canvas folder whose direction names no gradient, for the band's frame id `band-1-plain`. */
  mkdirSync(path.join(work, "project", "explore", "home"), { recursive: true });
  writeFileSync(path.join(work, "project", "explore", "home", "directions.json"), JSON.stringify({ directions: [{ id: "1-plain", look: { font: "Helvetica" }, references: [{ takes: "white cards on light gray" }] }] }));
});
after(() => {
  server?.close();
  if (work) rmSync(work, { recursive: true, force: true });
});

const PHONE = { w: 402, h: 874 };
const frame = (route, more = {}) => ({ id: route.slice(1), label: route, route, steps: [], viewport: PHONE, device: "phone", today: false, ...more });
const lines = (result) => result.refusals.map((one) => `${one.rule}: ${one.line}`).join("\n");

test("one browser pass over the fault pages: each refused under --quality with its measured line; a clean page passes", async () => {
  const frames = [frame("/low"), frame("/photo"), frame("/gradient-text"), frame("/emoji"), frame("/icon"), frame("/band", { id: "band-1-plain" }), frame("/clean"), frame("/sheet"), frame("/dialog")];
  const results = await checkFrames({ base, frames, impeccable: false, quality: true, canvasDir: work, slug: "home" });
  for (const one of Object.values(results)) assert.ok(!one.problem, one.problem);
  assert.match(lines(results.low), /quality-contrast: the words "\$0" \(p\.amount\): #15803d on #22c55e is 2\.\d\d to 1; large text needs 4\.5 to 1/);
  assert.match(lines(results.photo), /quality-contrast: the words "Holiday fund" \(p\.caption\): #ffffff on #e8e8e8 is 1\.\d\d to 1/);
  assert.match(lines(results["gradient-text"]), /quality-gradient-text: the words "Save more" \(h1\.hero\) are painted with a gradient/);
  assert.match(lines(results.emoji), /emoji: .*button\.add.* draws an emoji as interface/);
  assert.match(lines(results.icon), /quality-icon: the icon "Settings" \(svg\)|quality-icon: the icon svg/);
  assert.match(lines(results["band-1-plain"]), /quality-gradient: "Balance" \(div\.card\) paints a gradient background/);
  assert.equal(results.clean.refusals.length, 0, lines(results.clean));
  assert.doesNotMatch(lines(results.sheet), /4 days left|Settings|gear-under/);
  assert.match(lines(results.sheet), /quality-contrast: the words "Note" \(p\.in-sheet\)/);
  assert.equal(results.dialog.refusals.length, 0, lines(results.dialog));
  /* The quality refusals are not noted a second time. */
  assert.ok(!results.low.notes.some((one) => /\$0/.test(one)), results.low.notes.join("\n"));
});

test("without --quality, the same low contrast is a note; --frames ... --quality writes the refusals", async () => {
  const plain = await checkFrames({ base, frames: [frame("/low")], impeccable: false });
  assert.equal(plain.low.refusals.length, 0);
  assert.ok(plain.low.notes.some((one) => /"\$0"/.test(one)), plain.low.notes.join("\n"));
  const input = path.join(work, "in.json");
  const output = path.join(work, "out.json");
  writeFileSync(input, JSON.stringify({ base, frames: [frame("/low")], impeccable: false }));
  const ran = await new Promise((done) => {
    const child = spawn(process.execPath, [path.join(TOOL, "craft-check.mjs"), "--frames", input, output, "--quality"], { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (status) => done({ status, stderr }));
  });
  assert.equal(ran.status, 0, ran.stderr);
  const written = JSON.parse(readFileSync(output, "utf8"));
  assert.ok(written.low.refusals.some((one) => one.rule === "quality-contrast"), JSON.stringify(written.low));
});
