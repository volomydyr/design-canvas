/**
 * design-canvas — where the canvas answers, for the tools that talk to it (the oracle, drain, round).
 *
 * The canvas is its own server beside the project (`serve.mjs`), so its page and its API (`/design-canvas/<slug>`,
 * `/api/design-canvas/comments`, `/api/design-canvas/shots`) are there, never in the app. The address is, in this order:
 *
 *   1. `--canvas-url <address>` for one run;
 *   2. the canvas server of this project, started or reused through `serve.mjs` (a second start prints the same link at once).
 *
 * `--url` is the app's address in every tool (`appUrl` in settings.json): the live Open pass and the pages a capture photographs.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

import { TOOL_DIR } from "./project-root.mjs";

/** The value after `--canvas-url` in an argument list, or null. */
export function canvasUrlArg(argv = process.argv) {
  const at = argv.indexOf("--canvas-url");
  return at === -1 ? null : (argv[at + 1] ?? null);
}

/**
 * `{ base, from }` for project `root`: the address the canvas answers at, without a trailing slash, and where it came from ("flag",
 * "server"). `{ error }` when the canvas server could not be started, with the line it printed.
 */
export function canvasAddress({ root, argv = process.argv } = {}) {
  const given = canvasUrlArg(argv);
  if (given) return { base: given.replace(/\/+$/, ""), from: "flag" };
  const run = spawnSync(process.execPath, [path.join(TOOL_DIR, "serve.mjs"), "--project", root], { cwd: root, encoding: "utf8", timeout: 60_000 });
  const link = (run.stdout ?? "").trim().split("\n").filter(Boolean).pop() ?? "";
  if (run.status !== 0 || !/^https?:\/\/\S+\/design-canvas$/.test(link)) {
    const said = `${run.stderr ?? ""}`.trim().split("\n").filter(Boolean).pop() ?? run.error?.message ?? `exit ${run.status}`;
    return { error: `the canvas server did not start (${said})` };
  }
  return { base: link.slice(0, -"/design-canvas".length), from: "server" };
}
