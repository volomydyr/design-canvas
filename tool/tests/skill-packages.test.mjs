/**
 * The option check reads `.tsx` options with TypeScript, so a plain JavaScript project must get it from the skill: `typescript` is
 * one of the skill's own `dependencies` (which `npm ci --omit=dev`, the first run's install, puts in place), never a dev one.
 * It proves:
 *
 *   - package.json and its lockfile name it as a dependency of the skill, at one exact version
 *   - the option check finds the skill's copy for a project that has none, with no machine copy to fall back on
 *
 *   node --test tool/tests/skill-packages.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { SKILL } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

test("typescript is one of the skill's own dependencies, at one exact version, in package.json and its lockfile", () => {
  const manifest = JSON.parse(readFileSync(path.join(SKILL, "package.json"), "utf8"));
  assert.match(manifest.dependencies?.typescript ?? "", /^\d+\.\d+\.\d+$/, "named under dependencies, exactly");
  assert.equal(manifest.devDependencies?.typescript, undefined, "not a dev dependency, which --omit=dev leaves out");
  const lock = JSON.parse(readFileSync(path.join(SKILL, "package-lock.json"), "utf8"));
  assert.equal(lock.packages[""].dependencies.typescript, manifest.dependencies.typescript);
  const entry = lock.packages["node_modules/typescript"];
  assert.equal(entry?.version, manifest.dependencies.typescript);
  assert.notEqual(entry.dev, true, "installed by npm ci --omit=dev");
});

test("the option check finds the skill's TypeScript for a plain JavaScript project that has none", async () => {
  const project = mkdtempSync(path.join(tmpdir(), "skill-packages-plain-"));
  const emptyCache = mkdtempSync(path.join(tmpdir(), "skill-packages-cache-"));
  made.push(project, emptyCache);
  writeFileSync(path.join(project, "package.json"), '{ "name": "plain-app", "private": true }\n');
  const before = process.env.npm_config_cache;
  process.env.npm_config_cache = emptyCache;
  try {
    const { projectTypescript } = await import("../option-lint.mjs");
    const ts = projectTypescript(project);
    assert.ok(ts, "found");
    const manifest = JSON.parse(readFileSync(path.join(SKILL, "package.json"), "utf8"));
    assert.equal(ts.version, manifest.dependencies.typescript, "the skill's own copy");
  } finally {
    if (before === undefined) delete process.env.npm_config_cache;
    else process.env.npm_config_cache = before;
  }
});
