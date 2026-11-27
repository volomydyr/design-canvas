/**
 * The list of which project keeps which canvas port on this machine (`canvas-ports.json`, read and written by serve.mjs).
 *
 * A project keeps its port while it is stopped, so a link given out survives a restart. The list must also shrink: a project
 * whose folder is gone, or that no longer has a canvas, has left, and a port can belong to one project only. Without that the
 * hundred ports fill up over time (a worktree per task is a project each) and no new project can start.
 */
import { existsSync } from "node:fs";
import path from "node:path";

/** Whether a project still has a canvas on this machine. */
export const hasCanvas = (root) => existsSync(path.join(root, "design-canvas"));

/**
 * The list after `root` takes `port`: every other project that still has a canvas keeps its port, except one that held this
 * very port (it picks again at its next start). `exists` says whether a project is still there.
 */
export function keptPorts(all, root, port, exists = hasCanvas) {
  const kept = {};
  for (const [project, taken] of Object.entries(all)) {
    if (project === root) kept[root] = port;
    else if (taken !== port && exists(project)) kept[project] = taken;
  }
  kept[root] = port;
  return kept;
}
