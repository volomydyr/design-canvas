/**
 * A picture from another host that never draws is named when exploring ends, with the fix that fits why (explore.mjs, network.mjs),
 * and the check's line for it says the same (check-canvas.mjs).
 *
 *   node --test tool/tests/outside-images-named.test.mjs
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/outside-images-named.test.mjs     (the explorer runs too)
 *
 *   1. `imageFault`: an empty answer, an answer that is not a picture, a load the read guard cut, and one that failed otherwise; an
 *      error status that still carries a picture draws. `brokenImageLines`: one line per host and kind; no declaration for a host
 *      that answered with nothing drawable, `allowReads` only for one the guard cut and the settings do not list.
 *   2. The check: an image whose host answered empty is what the app shows and fails nothing; one cut by the guard or with no
 *      answer on record keeps the `allowReads` advice.
 *   3. The explorer on a small app showing a picture its host answers empty (as an icon service does for a site it has no icon
 *      for) and one the guard cut: both are named at the end of exploring; the next run names the cut one before it starts, until
 *      its host is in `allowReads`, which explores nothing again.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { brokenImageLines, imageFault, keptImageFault } from "../network.mjs";
import { NO_SKILL_DEPS, toolArgs } from "./skill-tools.mjs";

const ICON = "https://icons.example.invalid/ip3/www.example.com.ico";
const SLOW = "https://slow.example.invalid/banner.png";
/* The answers the run's store keeps (outside-reads.mjs): an icon service's empty answer, and a load the guard cut. */
const EMPTY = { status: 200, headers: { "content-type": "text/plain;charset=US-ASCII" }, body: "" };
const CUT = { failed: "timedout" };

/** Write answers into a run's store as outside-reads.mjs keeps them, so a page is served them as if fetched. */
function seedStore(dir, run, answers) {
  mkdirSync(path.join(dir, run), { recursive: true });
  for (const [url, answer] of Object.entries(answers)) {
    const key = `GET ${url}`;
    const name = createHash("sha256").update(key).digest("hex").slice(0, 32);
    writeFileSync(path.join(dir, run, `${name}.json`), JSON.stringify({ key, at: new Date().toISOString(), answer }));
  }
}

const made = [];
const servers = [];
after(async () => {
  for (const server of servers) await new Promise((done) => server.close(done));
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ 1. why, and the lines */

test("why a picture from another host never draws", () => {
  assert.deepEqual(imageFault({ status: 200, contentType: "text/plain;charset=US-ASCII", bytes: 0 }), { how: "empty", detail: "an empty answer (200, text/plain)" });
  assert.deepEqual(imageFault({ status: 200, contentType: "text/html", bytes: 900 }), { how: "not-image", detail: "an answer that is not a picture (200, text/html)" });
  assert.equal(imageFault({ status: 404, contentType: "image/png", bytes: 1478 }), null, "a placeholder icon sent with 404 draws");
  assert.equal(imageFault({ status: 200, contentType: "application/octet-stream", bytes: 50 }), null, "a picture sent as plain bytes draws");
  assert.equal(imageFault({ failed: "net::ERR_TIMED_OUT" }).how, "cut");
  assert.deepEqual(imageFault({ failed: "net::ERR_NAME_NOT_RESOLVED" }), { how: "failed", detail: "net::ERR_NAME_NOT_RESOLVED" });
  assert.equal(keptImageFault(EMPTY).how, "empty");
  assert.equal(keptImageFault(CUT).how, "cut");
  assert.equal(keptImageFault({ status: 200, headers: { "content-type": "image/png" }, body: Buffer.from("png").toString("base64") }), null);
});

test("one line per host: no declaration for nothing drawable, allowReads only for what the guard cut", () => {
  const records = [
    { url: ICON, host: "icons.example.invalid", how: "empty", detail: "an empty answer (200, text/plain)", routes: ["/teams/1/websites", "/websites"] },
    { url: "https://icons.example.invalid/ip3/blog.example.com.ico", host: "icons.example.invalid", how: "empty", detail: "an empty answer (200, text/plain)", routes: ["/websites"] },
    { url: SLOW, host: "slow.example.invalid", how: "cut", detail: "it did not answer in time", routes: ["/"] },
  ];
  const lines = brokenImageLines(records, { prefix: "explore: " });
  assert.equal(lines.length, 2, lines.join("\n"));
  assert.equal(
    lines[0],
    'explore: 2 picture(s) from icons.example.invalid never drew (https://icons.example.invalid/ip3/blog.example.com.ico, https://icons.example.invalid/ip3/www.example.com.ico), on /teams/1/websites, /websites: its host answered with an empty answer (200, text/plain), so the app shows them broken wherever they appear and "allowReads" would not change that. The capture and the check take them as the app shows them and say so once, so no brokenImages is needed',
  );
  assert.equal(
    lines[1],
    'explore: 1 picture(s) from slow.example.invalid never drew (https://slow.example.invalid/banner.png), on /: the read guard stopped waiting for its host. List it in design-canvas/settings.json as "allowReads": ["slow.example.invalid"] so they load, or declare brokenImages naming their address if the app really shows them broken',
  );
  const allowed = brokenImageLines(records.slice(2), { allowed: ["slow.example.invalid"] });
  assert.doesNotMatch(allowed[0], /List it in/, "a host the settings already list was not cut by the guard");
  assert.match(brokenImageLines(records.slice(2), { earlier: true })[0], /^in the last run, 1 picture\(s\)/);
});

/* ------------------------------------------------------------------ 2. the check's line */

test("the check takes an image its host answered empty as the app shows it, and tells one the guard cut", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "outside-named-store-"));
  made.push(dir);
  const run = "check-run";
  seedStore(dir, run, { [ICON]: EMPTY, [SLOW]: CUT });
  const was = { dir: process.env.CANVAS_OUTSIDE_DIR, run: process.env.CANVAS_OUTSIDE_RUN };
  process.env.CANVAS_OUTSIDE_DIR = dir;
  process.env.CANVAS_OUTSIDE_RUN = run;
  try {
    const { brokenImageProblems } = await import("../check-canvas.mjs");
    const shot = (source) => ({ images: { shown: 1, empty: 1, broken: 1, sources: [source] } });
    assert.deepEqual(brokenImageProblems({ id: "site" }, shot(ICON)), [], "an image its host answered empty is what the app shows");
    const [cut] = brokenImageProblems({ id: "hero" }, shot(SLOW));
    assert.match(cut, /the read guard stopped waiting for its host: let the image load \(its host in allowReads in design-canvas\/settings\.json\) and capture again/);
    const [unknown] = brokenImageProblems({ id: "other" }, shot("https://nowhere.example.invalid/a.png"));
    assert.match(unknown, /so the picture has holes in it: let the image load \(its host in allowReads in design-canvas\/settings\.json\)/, "no answer on record: both ways are named");
  } finally {
    for (const [name, value] of [["CANVAS_OUTSIDE_DIR", was.dir], ["CANVAS_OUTSIDE_RUN", was.run]]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

/* ------------------------------------------------------------------ 3. the explorer */

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const needsProject = (name, body) =>
  PROJECT && !NO_SKILL_DEPS ? test(name, { timeout: 600_000 }, body) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, body);

const run = (args, cwd, env) =>
  new Promise((resolve) => {
    let output = "";
    const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (code) => resolve({ code, output }));
  });

needsProject("pictures that never draw are named when exploring ends, and a cut one again before the next run starts", async () => {
  const html = (title) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body style="font:16px sans-serif">
<main><h1>${title}</h1><img src="${ICON}" width="16" height="16" alt="site icon"> <img src="${SLOW}" width="64" height="16" alt="banner"><p>The ${title} page</p></main></body></html>`;
  const TITLES = { "/": "Home", "/websites": "Websites" };
  const server = http.createServer((request, response) => {
    const at = new URL(request.url, "http://x").pathname;
    if (!TITLES[at]) return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html(TITLES[at]));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(path.join(tmpdir(), "outside-named-"));
  made.push(root);
  const write = (rel, text) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  };
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(root, "node_modules"));
  for (const route of Object.keys(TITLES)) write(`pages/${route === "/" ? "index" : route.slice(1)}.js`, "export default function Page() {\n  return null;\n}\n");
  write("design-canvas/settings.json", JSON.stringify({ appUrl: base }));
  /* Each run reads the answers kept for it, as a run whose first fetch of each came back so. */
  const store = path.join(root, "design-canvas", "rounds", "_outside");
  const explore = (runId) => {
    seedStore(store, runId, { [ICON]: EMPTY, [SLOW]: CUT });
    return run(toolArgs("explore.mjs", root, ["--canvas", "app", "--no-pictures"]), root, { ...process.env, CANVAS_OUTSIDE_DIR: store, CANVAS_OUTSIDE_RUN: runId });
  };
  const named = (output) => output.split("\n").filter((line) => /^explore: .*picture\(s\) from /.test(line));

  const first = await explore("run-1");
  assert.equal(first.code, 0, first.output.slice(-2500));
  const lines = named(first.output);
  assert.equal(lines.length, 2, `${lines.join("\n")}\n${first.output.slice(-2500)}`);
  assert.match(lines.find((line) => line.includes("icons.example.invalid")), /^explore: 1 picture\(s\) from icons\.example\.invalid never drew \(https:\/\/icons\.example\.invalid\/ip3\/www\.example\.com\.ico\), on \/, \/websites: its host answered with an empty answer \(200, text\/plain\).*no brokenImages is needed/);
  assert.match(lines.find((line) => line.includes("slow.example.invalid")), /the read guard stopped waiting for its host\. List it in design-canvas\/settings\.json as "allowReads": \["slow\.example\.invalid"\]/);
  const wrote = first.output.split("\n").findIndex((line) => line.startsWith("wrote "));
  assert.ok(first.output.split("\n").findIndex((line) => line === lines[0]) < wrote, "named before the run's last lines");

  const second = await explore("run-2");
  assert.equal(second.code, 0, second.output.slice(-2500));
  const before = second.output.split("\n").findIndex((line) => /^(ok|kept) /.test(line));
  const early = second.output.split("\n").findIndex((line) => /^explore: in the last run, 1 picture\(s\) from slow\.example\.invalid never drew/.test(line));
  assert.ok(early >= 0 && early < before, `the cut one is named before any page:\n${second.output.slice(0, 2500)}`);
  assert.doesNotMatch(second.output, /in the last run, .*icons\.example\.invalid/, "an empty answer is not the guard's to let through");

  write("design-canvas/settings.json", JSON.stringify({ appUrl: base, allowReads: ["slow.example.invalid"] }));
  const third = await explore("run-3");
  assert.equal(third.code, 0, third.output.slice(-2500));
  assert.doesNotMatch(third.output, /in the last run, .*slow\.example\.invalid/, "its host is listed now");
  assert.match(third.output, /changed only for hosts the pages load pictures or fonts from \(slow\.example\.invalid\): no page is explored again/);
});
