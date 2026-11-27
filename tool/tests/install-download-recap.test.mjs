/**
 * What a first install downloads survives an output cut to its last lines: the installer's last line repeats each download, its
 * size and how long it took. An agent ran the installer through `| tail -40` and the lines said before each download, the first
 * lines of the output, were cut; the person never saw them.
 *
 *   node --test tool/tests/install-download-recap.test.mjs
 *
 * The browser download is played by a stand-in for the skill's Playwright in a scratch copy of the skill: its dry run names a
 * browser folder under the test's own PLAYWRIGHT_BROWSERS_PATH, and its install marks that folder complete. Nothing is fetched.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { scratchSkill } from "./skill-tools.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-download-recap-")));
  made.push(dir);
  return dir;
};

/** A copy of the skill whose Playwright is a stand-in: every other package is the skill's own. Returns the copy's folder. */
function skillWithStandIn(dir) {
  const skill = path.dirname(scratchSkill(dir, { installer: true }));
  const real = realpathSync(path.join(SKILL, "node_modules"));
  unlinkSync(path.join(skill, "node_modules"));
  mkdirSync(path.join(skill, "node_modules"));
  for (const name of readdirSync(real)) if (name !== "playwright" && name !== ".bin") symlinkSync(path.join(real, name), path.join(skill, "node_modules", name));
  const version = JSON.parse(readFileSync(path.join(real, "playwright", "package.json"), "utf8")).version;
  const fake = path.join(skill, "node_modules", "playwright");
  mkdirSync(fake);
  writeFileSync(path.join(fake, "package.json"), JSON.stringify({ name: "playwright", version }));
  writeFileSync(
    path.join(fake, "cli.js"),
    [
      'const fs = require("fs"); const path = require("path");',
      'const folder = path.join(process.env.PLAYWRIGHT_BROWSERS_PATH, process.argv.includes("--no-shell") ? "chromium-0000" : "chromium_headless_shell-0000");',
      'if (process.argv.includes("--dry-run")) { console.log(`browser: chromium\\n  Install location:    ${folder}`); process.exit(0); }',
      'fs.mkdirSync(folder, { recursive: true }); setTimeout(() => { fs.writeFileSync(path.join(folder, "INSTALLATION_COMPLETE"), ""); }, 1200);',
    ].join("\n"),
  );
  return skill;
}

function project(dir) {
  const root = path.join(dir, "app");
  mkdirSync(path.join(root, "app"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), "{}\n");
  writeFileSync(path.join(root, "app", "layout.tsx"), "export default function Layout({ children }) {\n  return <html><body>{children}</body></html>;\n}\n");
  execFileSync("git", ["init", "-q"], { cwd: root, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  return root;
}

const install = (dir, skill, root) =>
  spawnSync(process.execPath, [path.join(skill, "scripts", "install-canvas.mjs"), "--target", root], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      PLAYWRIGHT_BROWSERS_PATH: path.join(dir, "browsers"),
      CANVAS_ANSWERS_FILE: path.join(dir, "answers.json"),
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      XDG_CONFIG_HOME: path.join(dir, "xdg"),
    },
  });

test("the last line repeats what was downloaded, how big and how long, so an output cut to its tail still shows it", () => {
  const dir = scratch();
  const skill = skillWithStandIn(dir);
  const root = project(dir);
  const result = install(dir, skill, root);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const lines = result.stdout.trimEnd().split("\n");
  /* Said first, before the download starts, as before. */
  assert.match(lines[0], /^Canvas tools: downloading the capture's browser, about \d+ MB \(about \d+ MB on disk\), this can take a few minutes$/);
  /* What `| tail -40` keeps, the new-user run's cut, holds the download, its size and its time. */
  const tail = lines.slice(-40);
  assert.match(tail.at(-1), /^Canvas tools: this install downloaded the capture's browser, about \d+ MB \(about \d+ MB on disk\), in \d+ seconds?\.$/);
  /* A short tail keeps it too. */
  assert.ok(tail.slice(-3).some((line) => line.startsWith("Canvas tools: this install downloaded")));
});

test("an install that downloads nothing says nothing about downloads at its end", () => {
  const dir = scratch();
  const skill = skillWithStandIn(dir);
  const root = project(dir);
  assert.equal(install(dir, skill, root).status, 0);
  const again = install(dir, skill, root);
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.doesNotMatch(again.stdout, /Canvas tools: (?:downloading|this install downloaded)/);
});
