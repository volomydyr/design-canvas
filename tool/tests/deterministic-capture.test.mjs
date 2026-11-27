/**
 * A capture of a one-page app draws the same picture every run when nothing in the code changed: the page's slow timers are held
 * (a toast stays as it shows, whatever the run's pace) and its motion is done at once, as the explorer takes the same pages; and
 * every capture browser rasterizes text and tiles the same way each run (`STEADY_RASTER` in capture.mjs).
 *
 *   node --test tool/tests/deterministic-capture.test.mjs
 *
 * Runs the real `capture.mjs` against a small server in this process, with the skill's own Playwright.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const skip = NO_SKILL_DEPS ? { skip: NO_SKILL_DEPS } : { timeout: 180_000 };

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/* A one-page app: Pay shows a toast that hides itself after 2.6 s, and asks the server for the new balance, which takes 3.5 s. The
   capture waits for that answer, so the toast's own timer has run out by the picture unless it is held. */
const APP = `<!doctype html><html><head><meta charset="utf-8"><title>Pay</title></head><body style="font:16px sans-serif">
<h1>Bills</h1><p id="balance">Balance due</p><button id="pay" type="button">Pay</button><div id="toast" hidden>Rent paid</div>
<script>
document.getElementById("pay").onclick = () => {
  const toast = document.getElementById("toast");
  toast.hidden = false;
  setTimeout(() => (toast.hidden = true), 2600);
  fetch("/balance").then((r) => r.text()).then((text) => (document.getElementById("balance").textContent = text));
};
</script></body></html>`;

let server;
let base;
before(async () => {
  if (NO_SKILL_DEPS) return;
  server = http.createServer((req, res) => {
    const at = new URL(req.url, "http://x").pathname;
    if (at === "/balance") {
      setTimeout(() => {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("Balance paid");
      }, 3500);
      return;
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(APP);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

function project(screens) {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-deterministic-"));
  made.push(root);
  writeFileSync(path.join(root, "package.json"), "{}\n");
  /* One served page and nothing else: a one-page app, as the plain adapter reads one. */
  mkdirSync(path.join(root, "public"), { recursive: true });
  writeFileSync(path.join(root, "public", "index.html"), APP);
  mkdirSync(path.join(root, "design-canvas", "shots", "pay"), { recursive: true });
  const screensFile = path.join(root, "screens.json");
  writeFileSync(screensFile, JSON.stringify({ viewport: { w: 600, h: 400 }, screens, network: [], explorations: [], successors: {} }));
  return { root, screensFile };
}

function capture({ root, screensFile }, { onChild } = {}) {
  let out = "";
  const child = spawn(
    process.execPath,
    [path.join(TOOL, "capture.mjs"), "--canvas", "pay", "--screens-file", screensFile, "--url", base, "--no-warm", "--no-login-check", "--no-delta", "--lanes", "1", "--project", root],
    { cwd: root, env: { ...process.env, CLAUDECODE: "" } },
  );
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stderr.on("data", (chunk) => (out += chunk));
  onChild?.(child);
  return new Promise((resolve) => child.on("close", (code) => resolve({ code, out })));
}

test("on a one-page app a toast is photographed as it shows, even when the page's data keeps the capture waiting past its timer", skip, async () => {
  const one = project([
    {
      id: "paid",
      label: "Paid",
      route: "/",
      url: "/",
      view: "flow",
      steps: [{ click: "Pay" }],
      expect: ["Rent paid", "Balance paid"],
      network: [],
      oneViewport: true,
    },
  ]);
  const { out } = await capture(one);
  const shots = JSON.parse(readFileSync(path.join(one.root, "design-canvas", "shots", "pay", "manifest.json"), "utf8")).shots;
  const paid = shots.find((shot) => shot.screenId === "paid");
  assert.ok(paid, out);
  assert.deepEqual(
    paid.claims.map((claim) => [claim.claim, claim.met]),
    [
      ["Rent paid", true],
      ["Balance paid", true],
    ],
    out,
  );
});

/** The command line of the browser a process launched: its child with Playwright's pipe flag. */
function browserArgsOf(pid) {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,command="], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter(Boolean);
  return rows.find((one) => Number(one[2]) === pid && one[3].includes("--remote-debugging-pipe"))?.[3] ?? null;
}

test("the capture browser rasterizes the same way every run, and keeps the GPU for WebGL and camera views", skip, async () => {
  const one = project([{ id: "paid", label: "Paid", route: "/", url: "/", view: "flow", steps: [{ click: "Pay" }], expect: ["Rent paid"], network: [], oneViewport: true }]);
  let seen = null;
  let timer = null;
  const done = capture(one, {
    onChild: (child) => {
      timer = setInterval(() => {
        seen ??= browserArgsOf(child.pid);
      }, 100);
    },
  });
  await done;
  clearInterval(timer);
  assert.ok(seen, "the capture's browser was seen running");
  for (const flag of ["--disable-gpu-rasterization", "--disable-font-subpixel-positioning", "--font-render-hinting=none", "--disable-lcd-text", "--force-color-profile=srgb", "--enable-gpu"])
    assert.ok(seen.includes(flag), `${flag} in ${seen}`);
});
