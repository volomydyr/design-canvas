/**
 * The core's own suite (core/__tests__, vitest), run from here so it stays in the skill and never joins a project's tests.
 * It needs React and vitest, which a project carries and the skill does not: point CANVAS_TEST_PROJECT at a project that has
 * both, and the core is copied into a scratch folder beside a link to that project's node_modules.
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/core.test.mjs
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const PROJECT = process.env.CANVAS_TEST_PROJECT;
const vitest = PROJECT && path.join(PROJECT, "node_modules", ".bin", "vitest");

test("the core's vitest suite passes", { skip: vitest && existsSync(vitest) ? false : "set CANVAS_TEST_PROJECT to a project that has vitest and react to run the core's suite", timeout: 300_000 }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-core-"));
  try {
    cpSync(path.join(SKILL, "core"), path.join(dir, "core"), { recursive: true });
    symlinkSync(path.join(PROJECT, "node_modules"), path.join(dir, "node_modules"));
    /* A unit test may read a fixture kept with the tool's tests: those folders go along, at the same place beside core. */
    for (const file of readdirSync(path.join(SKILL, "core", "__tests__")).filter((name) => /\.tsx?$/.test(name)))
      for (const [, name] of readFileSync(path.join(SKILL, "core", "__tests__", file), "utf8").matchAll(/"\.\.\/\.\.\/tool\/tests\/fixtures\/([^/"]+)/g)) {
        const to = path.join(dir, "tool", "tests", "fixtures", name);
        if (!existsSync(to)) cpSync(path.join(SKILL, "tool", "tests", "fixtures", name), to, { recursive: true });
      }
    /* A unit test may load one of the skill's tools (`../../tool/<name>.mjs`): the tool goes along at the same place, with the tools
       it imports in turn; what a tool imports from core/ is already in the copy. */
    const copyTool = (name) => {
      const to = path.join(dir, "tool", name);
      if (existsSync(to)) return;
      cpSync(path.join(SKILL, "tool", name), to);
      for (const [, next] of readFileSync(to, "utf8").matchAll(/from\s+"\.\/([\w./-]+\.mjs)"/g)) copyTool(path.normalize(path.join(path.dirname(name), next)));
    };
    for (const file of readdirSync(path.join(SKILL, "core", "__tests__")).filter((name) => /\.tsx?$/.test(name)))
      for (const [, name] of readFileSync(path.join(SKILL, "core", "__tests__", file), "utf8").matchAll(/"\.\.\/\.\.\/tool\/([\w-]+\.mjs)"/g)) copyTool(name);
    /* The copy is outside the skill: a test that compares with the skill's own tools is pointed at it. */
    const run = spawnSync(vitest, ["run", "core"], { cwd: dir, encoding: "utf8", env: { ...process.env, DESIGN_CANVAS_SKILL: SKILL } });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`.trim().split("\n").slice(-30).join("\n"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
