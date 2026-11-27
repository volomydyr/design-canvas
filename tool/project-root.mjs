/**
 * design-canvas — which project a tool works on, one rule for every tool, the hook and every spawn.
 *
 * The tools live once, in the skill, and run against a project:
 *
 *   node <skill>/tool/<tool>.mjs [--project <root>] ...
 *
 * The project is `--project <root>` when it is given, else the git top of the working directory, else the working directory. Its
 * canvas folder is `<root>/design-canvas/`, which holds only the project's data (the screen list, settings, pictures, comments,
 * rounds, evidence, review pages). Nothing of the tool is read from there.
 *
 * Only `node:` modules are imported, and stack.mjs, which imports only `node:` modules, so the hook can load this file inside its
 * own try and fail open.
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { platformOf } from "./stack.mjs";

/** The folder the tools are in: the skill's `tool/`. */
export const TOOL_DIR = path.dirname(fileURLToPath(import.meta.url));
/** The skill's folder. */
export const SKILL_DIR = path.dirname(TOOL_DIR);
/** The skill's core, the one every tool uses. */
export const CORE_DIR = path.join(SKILL_DIR, "core");

const real = (at) => {
  try {
    return realpathSync(at);
  } catch {
    return path.resolve(at);
  }
};

/** The value after `--project` (or `--project=<root>`) in an argument list, or null. */
export function projectArg(argv = process.argv) {
  for (let at = 0; at < argv.length; at += 1) {
    if (argv[at] === "--project") return argv[at + 1] ?? null;
    if (typeof argv[at] === "string" && argv[at].startsWith("--project=")) return argv[at].slice("--project=".length);
  }
  return null;
}

/** The git top of a folder, or null when it is not in a git work tree. */
function gitTop(cwd) {
  try {
    const top = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return top || null;
  } catch {
    return null;
  }
}

/**
 * `{ root, canvasDir, from }`: the project this run works on and its canvas folder. `from` says how it was found: "flag", "git"
 * or "cwd".
 */
export function projectFrom({ argv = process.argv, cwd = process.cwd() } = {}) {
  const given = projectArg(argv);
  let root;
  let from;
  if (given) {
    root = real(path.resolve(cwd, given));
    from = "flag";
  } else {
    const top = gitTop(cwd);
    root = real(top ?? cwd);
    from = top ? "git" : "cwd";
  }
  return { root, canvasDir: path.join(root, "design-canvas"), from };
}

/** An argument list with `--project <root>` added, unless it already names a project. For every tool that starts another. */
export const withProject = (args, root) => (projectArg(args) ? args : [...args, "--project", root]);

/** An argument list without `--project` and its value. */
export const withoutProject = (args) =>
  args.filter((one, at) => one !== "--project" && !(typeof one === "string" && one.startsWith("--project=")) && args[at - 1] !== "--project");

/** A tool file of this copy, by name. */
export const toolFile = (name) => path.join(TOOL_DIR, name);

/** A core file of this copy, by name. */
export const coreFile = (name) => path.join(CORE_DIR, name);

/**
 * How a printed line names one of the tools, for an agent to run as it is: `node <skill>/tool/<name>` with this checkout's real
 * path.
 */
export function toolCommand(name) {
  const file = path.join(TOOL_DIR, name);
  return `node ${/[\s"'$`\\]/.test(file) ? JSON.stringify(file) : file}`;
}

/**
 * A phone app, not a web one (`platformOf` in stack.mjs): `{ expoRouter }`, with the platform ("react-native", "ios", "android"
 * or "flutter") as a non-enumerable `platform`, so the record compares and prints as it always has. A React Native app's screens
 * are photographed in the iOS Simulator (`capture-sim.mjs`), an exploration's options render in an Expo Router route
 * (`expoRouter`), and nothing of the canvas's web pages (the Design System specimen, the state pin) goes into it. Null for a web
 * app or a folder that is no project.
 */
export function nativeApp(root) {
  const found = platformOf(root);
  if (!found || found.platform === "web") return null;
  return Object.defineProperty({ expoRouter: found.expoRouter }, "platform", { value: found.platform, enumerable: false });
}
