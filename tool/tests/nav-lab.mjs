/**
 * The navigation lab: the lab canvas (lab-canvas.mjs, with its new and changed screens) plus what a person's walk through the
 * comments has to meet besides: a foldable phone's two folds of one page (each with a note), a phone screen waiting as changed
 * (so new and changed screens wait on two devices), and a note at the very bottom of the long page.
 *
 * `buildNavLab({ out })` writes it into `out` and returns every note with its canvas and state (`notes`), the same list the lab
 * writes to `<out>/lab-notes.json`. Serve it as the lab canvas is served (CANVAS_ANSWERS_FILE=<out>/machine/answers.json).
 */
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { buildLabCanvas } from "./lab-canvas.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export async function buildNavLab({ out }) {
  const OUT = path.resolve(out);
  const built = await buildLabCanvas({ out: OUT, queues: true });
  const CANVAS = path.join(OUT, "design-canvas");

  /* The two folds of one page on a foldable phone, and a phone screen that only waits as changed. */
  const flowsFile = path.join(CANVAS, "project", "flows.ts");
  const anchor = `        {
          id: "item-list-phone",`;
  const flows = readFileSync(flowsFile, "utf8");
  if (!flows.includes(anchor)) throw new Error("the lab's declaration changed: item-list-phone not found");
  const screen = (id, label, extra) => `        {
          id: "${id}",
          label: "${label}",
          note: "The first page after signing in",
          route: "/home",
          kind: "Pages",
          device: "phone",
          ${extra}
          source: ["app/home/page.tsx"],
        },
`;
  writeFileSync(
    flowsFile,
    flows.replace(
      anchor,
      screen("home-unfolded", "Home, Unfolded", `fold: "unfolded",`) +
        screen("home-folded", "Home, Folded", `fold: "folded",`) +
        screen("sign-in-phone", "Sign in", "").replace('route: "/home"', 'route: "/sign-in"') +
        anchor,
    ),
  );
  const manifestFile = path.join(CANVAS, "shots", "sample", "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  const phone = manifest.shots.find((one) => one.screenId === "item-list-phone");
  const { small: _small, ...rest } = phone;
  for (const [id, w, h, fold] of [
    ["home-unfolded", 951, 669, "unfolded"],
    ["home-folded", 466, 678, "folded"],
    ["sign-in-phone", 390, 844, null],
  ]) {
    cpSync(path.join(CANVAS, "shots", "sample", "item-list-phone.webp"), path.join(CANVAS, "shots", "sample", `${id}.webp`));
    manifest.shots.push({ ...rest, screenId: id, file: `design-canvas/shots/sample/${id}.webp`, w, h, hash: `lab-${id}`, origins: [], ...(fold ? { fold } : {}) });
  }
  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);

  const before = process.env.CANVAS_ANSWERS_FILE;
  process.env.CANVAS_ANSWERS_FILE = path.join(OUT, "machine", "answers.json");
  const notes = [...built.listed];
  try {
    const { commentPaths, readCommentFile, writeCommentFile } = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
    const paths = commentPaths(CANVAS, "sample");
    const file = await readCommentFile(paths);
    let n = file.maxId ?? 0;
    const at = (minute) => new Date(Date.UTC(2026, 10, 2, 9, minute)).toISOString();
    const add = (screenId, place, region) => {
      n += 1;
      const id = `c${n}`;
      cpSync(path.join(CANVAS, "shots", "sample", `${screenId}.webp`), path.join(paths.images, `${id}.png`));
      file.comments.push({
        id,
        kind: "note",
        flowId: "items",
        screenId,
        label: screenId,
        route: `/${screenId}`,
        state: null,
        region,
        image: `design-canvas/comments/sample/${id}.png`,
        note: `Note ${id} on ${screenId}, ${place}`,
        createdAt: at(n),
        handedOffAt: at(n + 1),
        consumedAt: at(n + 2),
        answer: { text: `Done for ${id}`, at: at(n + 2) },
      });
      notes.push({ id, canvas: "sample", screenId, state: "review", place });
    };
    add("home-unfolded", "middle", { xPct: 30, yPct: 40, wPct: 30, hPct: 10 });
    add("home-folded", "top", { xPct: 10, yPct: 6, wPct: 40, hPct: 8 });
    add("item-history", "very bottom", { xPct: 8, yPct: 96, wPct: 40, hPct: 3 });
    file.waiting = { ...(file.waiting ?? {}), "sign-in-phone": "changed" };
    await writeCommentFile(paths, file);
  } finally {
    if (before === undefined) delete process.env.CANVAS_ANSWERS_FILE;
    else process.env.CANVAS_ANSWERS_FILE = before;
  }
  writeFileSync(path.join(OUT, "lab-notes.json"), `${JSON.stringify(notes, null, 1)}\n`);
  return { ...built, notes };
}
