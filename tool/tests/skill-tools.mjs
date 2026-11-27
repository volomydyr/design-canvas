/**
 * What the tests share about running the tools from the skill against a throwaway project: the tools are the skill's own files,
 * the project is named with `--project`, and its `design-canvas/` folder holds only data. Playwright and esbuild come from the
 * skill's own node_modules (`npm install` at the skill root).
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const TOOL = path.join(SKILL, "tool");

const resolves = (name) => {
  try {
    createRequire(path.join(SKILL, "package.json")).resolve(name);
    return true;
  } catch {
    return false;
  }
};
/** A skip reason when the skill's own dependencies are not installed, or false. */
export const NO_SKILL_DEPS = resolves("esbuild") && resolves("playwright") ? false : "run npm install at the skill root first";

/** One of the skill's tools by name. */
export const toolFile = (name) => path.join(TOOL, name);

/** A command line for one of the skill's tools run against `root`: the file, then the arguments with the project named. */
export const toolArgs = (name, root, args = []) => [toolFile(name), ...args, "--project", root];

/**
 * Every canvas server process on this machine serving the project at `root` (a `serve.mjs --foreground --project <root>`), whatever
 * its records say: `[{ pid, port }]`, `port` null when its command line names none.
 */
export function canvasServersOf(root) {
  const listed = spawnSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" });
  const project = new RegExp(`--project ${root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\s|$)`);
  return String(listed.stdout ?? "")
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(.*)$/.exec(line))
    .filter((one) => one && /[\\/]serve\.mjs\s/.test(one[2]) && /\s--foreground(?:\s|$)/.test(one[2]) && project.test(one[2]))
    .map((one) => ({ pid: Number(one[1]), port: Number(/--port (\d+)/.exec(one[2])?.[1]) || null }));
}

/**
 * Stop the canvas server a run started for the project at `root`, if one is running. With `{ strict: true }`, a server `--stop`
 * left running (one no record names, such as a start that gave up waiting for it) is stopped too, and an Error names each one, so
 * a test that ends with it fails loudly instead of leaving a server behind.
 */
export function stopCanvasServer(root, { strict = false } = {}) {
  const run = spawnSync(process.execPath, [toolFile("serve.mjs"), "--stop", "--project", root], { cwd: root, encoding: "utf8", timeout: 30_000 });
  if (!strict) return run;
  const left = canvasServersOf(root);
  for (const one of left) {
    try {
      process.kill(one.pid, "SIGTERM");
    } catch {
      /* Gone already. */
    }
  }
  const until = Date.now() + 5_000;
  while (Date.now() < until && canvasServersOf(root).length > 0) spawnSync("sleep", ["0.2"]);
  for (const one of canvasServersOf(root)) {
    try {
      process.kill(one.pid, "SIGKILL");
    } catch {
      /* Gone already. */
    }
  }
  if (left.length > 0)
    throw new Error(`a canvas server outlived serve.mjs --stop for ${root}, and was stopped now: ${left.map((one) => `pid ${one.pid}${one.port ? ` on port ${one.port}` : ""}`).join(", ")}`);
  return run;
}

/** The tool's subfolders its files import (the platform adapters, the device layer, the app drivers, ...), copied whole when present. */
export const TOOL_FOLDERS = ["platforms", "device", "drivers", "owners", "lang", "server", "runtime"];

/**
 * A scratch copy of the skill a test may change (a module taken out, a stub put in), laid out as the skill is: `SKILL.md`, `core/`,
 * `tool/` with every file at its top, the share page and the subfolders the tools import (`TOOL_FOLDERS`), and the skill's own
 * node_modules linked in, and `scripts/`. `{ installer: true }` adds `stubs/`, so the copy's own installer can be run. Returns the
 * copy's `tool/` folder.
 */
export function scratchSkill(dir, { installer = false } = {}) {
  const skill = path.join(dir, "skill");
  const tool = path.join(skill, "tool");
  mkdirSync(path.join(tool, "review"), { recursive: true });
  copyFileSync(path.join(SKILL, "SKILL.md"), path.join(skill, "SKILL.md"));
  cpSync(path.join(SKILL, "core"), path.join(skill, "core"), { recursive: true, filter: (source) => !source.includes("__tests__") });
  for (const one of readdirSync(TOOL, { withFileTypes: true })) if (one.isFile()) copyFileSync(path.join(TOOL, one.name), path.join(tool, one.name));
  copyFileSync(path.join(TOOL, "review", "page.html"), path.join(tool, "review", "page.html"));
  for (const folder of TOOL_FOLDERS) if (existsSync(path.join(TOOL, folder))) cpSync(path.join(TOOL, folder), path.join(tool, folder), { recursive: true });
  /* Every entry tool starts with the catch-up in scripts/catch-up.mjs, so scripts/ is part of every copy. */
  cpSync(path.join(SKILL, "scripts"), path.join(skill, "scripts"), { recursive: true });
  if (installer) cpSync(path.join(SKILL, "stubs"), path.join(skill, "stubs"), { recursive: true });
  if (existsSync(path.join(SKILL, "node_modules"))) symlinkSync(path.join(SKILL, "node_modules"), path.join(skill, "node_modules"));
  return tool;
}
