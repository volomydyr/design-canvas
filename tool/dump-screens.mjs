#!/usr/bin/env node
/**
 * design-canvas — the declaration, straight from source.
 *
 *   node <skill>/tool/dump-screens.mjs [--project <root>] --canvas <slug> > screens.json
 *
 * The capture reads its declaration through `screensFor` (below), in process, from `project/flows.ts`: no server is needed,
 * so a capture against a production build (where the declaration route 404s) reads the same screens a dev capture does. The
 * shape is the one `/api/design-canvas/shots?screens=1` serves (`core/shots-route.ts`), so the oracle and the capture agree.
 * The declaration imports nothing that runs, so bundling it never executes app code.
 *
 * `--dir <a design-canvas folder>` reads that folder's declaration instead of the project's (the installer judges a
 * project's declaration by the new version's rules this way), and `--list` prints the slugs the declaration holds, as JSON.
 * Every screen that declares `variants` is expanded into one frame per variant (`declarations.mjs`).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { declarationFor, loadDeclarations, slugsOf } from "./declarations.mjs";
import { projectFrom } from "./project-root.mjs";

/* `screenUrl` and `viewportFor` in core/ are the source of truth for these two rules; they are inlined because this script
   runs under bare node with no TypeScript in reach. */
const CANVAS_STATE_PARAM = "canvas";
/* Null for an explanation frame (no route on purpose). */
const screenUrl = (route, state) =>
  !route
    ? null
    : state
      ? `${route}${route.includes("?") ? "&" : "?"}${CANVAS_STATE_PARAM}=${encodeURIComponent(state)}`
      : route;
/** A tablet's size when the declaration names none: `TABLET_VIEWPORT` in core/types.ts. */
export const TABLET_VIEWPORT = { w: 1024, h: 768 };
/** The viewport a screen is photographed at: its own, else its device's, else the canvas's (`viewportFor` in core/types.ts). */
export const viewportFor = (screen, declaration) => {
  if (screen.viewport) return screen.viewport;
  const device = screen.device ?? "desktop";
  return declaration.devices?.[device] ?? (device === "tablet" ? TABLET_VIEWPORT : declaration.viewport);
};

/** The served shape of one declaration (also how `recapture.mjs` reads the frames it judges). */
export function project(declaration) {
  /* Both views: an exploration's directions are real routes and are captured like a flow's screens. */
  const groups = [
    /* Today's frames kept only as an exploration's before are drawn in no view (`reference` on CanvasFlow). */
    ...declaration.flows.map((flow) => ({ ...flow, view: flow.reference ? "reference" : "flow" })),
    ...(declaration.explorations ?? []).map((one) => ({ ...one, view: "exploration" })),
  ];
  const list = (value) => (value ? (Array.isArray(value) ? value : [value]) : undefined);
  /* A frame of the flows that shows a screen again on purpose, by its very steps (a journey's way in: `repeats`, `flowOnly`), is
     that screen's picture: it and the screen measure the same arrows. A repeat by other steps is a picture of its own. */
  const byId = new Map(groups.flatMap((group) => group.screens.map((one) => [one.id, one])));
  const sameAs = new Map();
  for (const group of groups)
    if (group.view === "flow")
      for (const one of group.screens) {
        const of = one.repeats && one.flowOnly ? byId.get(one.repeats) : null;
        if (of && !of.repeats && of.route === one.route && (of.state ?? null) === (one.state ?? null) && JSON.stringify(of.steps ?? []) === JSON.stringify(one.steps ?? []) && (of.device ?? null) === (one.device ?? null)) sameAs.set(one.id, of.id);
      }
  const shownAgain = new Set(sameAs.values());
  const originsOf = (screen, group) => {
    const own = sameAs.get(screen.id) ?? screen.id;
    if (!shownAgain.has(own))
      return (group.edges ?? []).filter((edge) => edge.from === screen.id && edge.origin).map((edge) => ({ to: edge.to, origin: edge.origin }));
    const ids = new Set([own, ...[...sameAs].filter(([, of]) => of === own).map(([id]) => id)]);
    const out = new Map();
    for (const other of groups)
      if (other.view === "flow")
        for (const edge of other.edges ?? []) if (ids.has(edge.from) && edge.origin && !out.has(`${edge.to}|${edge.origin}`)) out.set(`${edge.to}|${edge.origin}`, { to: edge.to, origin: edge.origin });
    return [...out.values()];
  };
  const screens = groups.flatMap((group) =>
    group.screens.map((screen) => ({
      ...screen,
      /* The app it is taken from: its own, else its flow's (`app` on CanvasFlow); absent for the project's own app. */
      ...(screen.app ?? (group.view === "exploration" ? undefined : group.app) ? { app: screen.app ?? group.app } : {}),
      flowId: group.id,
      view: group.view,
      deviceViewport: viewportFor(screen, declaration),
      url: screenUrl(screen.route, screen.state),
      expect: list(screen.expect),
      expectMissing: list(screen.expectMissing),
      network: screen.network ?? [],
      /* Origins live on edges; the capture measures them per screen, so they are gathered onto their source screen. A screen shown
         again on purpose in another flow (`repeats`, a journey's way in) is the same picture: its arrows and the screen's are
         gathered onto both, so one picture measures them all. */
      origins: originsOf(screen, group),
    })),
  );
  return {
    title: declaration.title,
    note: declaration.note,
    /* A redesign's canvas: every frame names its original (`unsaidOriginalProblems`). */
    ...(declaration.redesign ? { redesign: true } : {}),
    kinds: declaration.kinds ?? null,
    groups: declaration.flows.map((flow) => ({
      id: flow.id,
      title: flow.title,
      note: flow.note,
      groupedOnly: flow.groupedOnly ?? false,
      ...(flow.reference ? { reference: true } : {}),
      ...(flow.app ? { app: flow.app } : {}),
      edges: (flow.edges ?? []).map((edge) => ({
        from: edge.from,
        to: edge.to,
        label: edge.label ?? null,
        origin: edge.origin ?? null,
        noOrigin: edge.noOrigin ?? null,
      })),
    })),
    successors: declaration.successors ?? {},
    viewport: declaration.viewport,
    forbid: declaration.forbid ?? [],
    network: declaration.network ?? [],
    explorations: (declaration.explorations ?? []).map((one) => ({
      id: one.id,
      original: one.original ?? null,
      ...(one.mode ? { mode: one.mode } : {}),
      ...(one.pages ? { pages: true } : {}),
      directions: one.screens.filter((screen) => !screen.under).length,
      screens: one.screens.map((screen) => ({
        id: screen.id,
        under: screen.under ?? null,
        marks: screen.marks ?? [],
        stickyOn: screen.stickyOn ?? null,
        evidence: screen.evidence ?? [],
        ...(screen.redesigns === undefined ? {} : { redesigns: screen.redesigns }),
      })),
    })),
    screens,
  };
}

async function load(canvasDir) {
  try {
    return await loadDeclarations(canvasDir);
  } catch (error) {
    throw new Error(`could not read ${path.join(canvasDir, "project", "flows.ts")}: ${String(error?.message ?? error).split("\n")[0]}`);
  }
}

/**
 * One canvas's declaration in the served shape, read from `<canvasDir>/project/flows.ts`. Throws one sentence when the file
 * cannot be read or names no such canvas; `slug` may be left out when the project declares one canvas.
 */
export async function screensFor(canvasDir, slug) {
  const picked = declarationFor(await load(canvasDir), slug);
  if (picked.error) throw new Error(picked.error);
  return project(picked.declaration);
}

/* Run as a command (not imported). Compared through realpath: a temp folder can be reached through a symlink. */
const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) {
  const argOf = (name) => {
    const at = process.argv.indexOf(`--${name}`);
    return at >= 0 ? process.argv[at + 1] : undefined;
  };
  let loaded;
  try {
    loaded = await load(argOf("dir") ? path.resolve(argOf("dir")) : projectFrom().canvasDir);
  } catch (error) {
    console.error(`dump-screens: ${error.message}`);
    process.exit(1);
  }
  if (process.argv.includes("--list")) {
    process.stdout.write(`${JSON.stringify(slugsOf(loaded))}\n`);
    process.exit(0);
  }
  const picked = declarationFor(loaded, argOf("canvas"));
  if (picked.error) {
    console.error(picked.error);
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify(project(picked.declaration), null, 2)}\n`);
}
