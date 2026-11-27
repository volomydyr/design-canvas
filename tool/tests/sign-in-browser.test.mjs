/**
 * The sign-in window needs the full Chromium: a window a person sees cannot run on the capture's headless shell, which is all the
 * skill's install puts in place. tool/sign-in.mjs fetches the full one before it opens its window (`windowBrowser`), after one line
 * saying so, and only when the window is visible and no browser channel is named. It proves:
 *
 *   - a headless run and a named channel fetch nothing
 *   - a visible window on a machine with only the shell installs the full Chromium first (`install --no-shell chromium`), saying so
 *   - an install that fails stops with the command a person can run
 *   - the main run asks for it before the window is opened
 *
 * The real download, from a browser folder holding only the shell, is proved by the wiring package's run (window-browser-proof).
 *
 *   node --test tool/tests/sign-in-browser.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import * as signIn from "../sign-in.mjs";
import { TOOL } from "./skill-tools.mjs";

const { windowBrowser } = signIn;
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A stand-in for the skill's Playwright: the dry run names `folder`, the install marks it complete unless `fails`. */
function fakePlaywright({ fails = false } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "sign-in-browser-"));
  made.push(dir);
  const folder = path.join(dir, "chromium-1234");
  const calls = [];
  const run = (command, args) => {
    calls.push(args.slice(1));
    if (args.includes("--dry-run")) return { status: 0, stdout: `browser: chromium version 140.0\n  Install location:    ${folder}\n`, stderr: "" };
    if (fails) return { status: 1, stdout: "", stderr: "Error: getaddrinfo ENOTFOUND cdn.playwright.dev" };
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "INSTALLATION_COMPLETE"), "");
    return { status: 0, stdout: "", stderr: "" };
  };
  return { dir, folder, calls, run };
}

test("a headless run and a named channel fetch nothing", async () => {
  const fake = fakePlaywright();
  assert.deepEqual(await windowBrowser?.({ headless: true, skill: fake.dir, run: fake.run, say: () => {} }), { ran: false });
  assert.deepEqual(await windowBrowser({ channel: "chrome", skill: fake.dir, run: fake.run, say: () => {} }), { ran: false });
  assert.deepEqual(fake.calls, []);
});

test("a visible window on a machine with only the shell installs the full Chromium first, saying so", async () => {
  const fake = fakePlaywright();
  const said = [];
  const got = await windowBrowser?.({ skill: fake.dir, run: fake.run, say: (line) => said.push(line) });
  assert.deepEqual(got, { ran: true });
  assert.deepEqual(fake.calls, [
    ["install", "--dry-run", "--no-shell", "chromium"],
    ["install", "--no-shell", "chromium"],
  ]);
  assert.deepEqual(said, ["Canvas tools: downloading the browser for the sign-in window, about 180 MB (about 350 MB on disk), this can take a few minutes"]);
  /* In place now: asked again, nothing is fetched or said. */
  said.length = 0;
  fake.calls.length = 0;
  assert.deepEqual(await windowBrowser({ skill: fake.dir, run: fake.run, say: (line) => said.push(line) }), { ran: false });
  assert.deepEqual(fake.calls, [["install", "--dry-run", "--no-shell", "chromium"]]);
  assert.deepEqual(said, []);
});

test("an install that fails stops with the command a person can run", async () => {
  const fake = fakePlaywright({ fails: true });
  const got = await windowBrowser?.({ skill: fake.dir, run: fake.run, say: () => {} });
  assert.match(got.error, /^the sign-in window's browser could not be installed \(Error: getaddrinfo ENOTFOUND cdn\.playwright\.dev\): run node ".*cli\.js" install --no-shell chromium, then this again$/);
});

test("the main run asks for the window's browser before it opens the window", () => {
  const source = readFileSync(path.join(TOOL, "sign-in.mjs"), "utf8");
  const main = source.slice(source.indexOf("async function main()"));
  assert.ok(main.indexOf("windowBrowser(") > 0, "main calls windowBrowser");
  assert.ok(main.indexOf("windowBrowser(") < main.indexOf("signIn({"), "before the window opens");
});
