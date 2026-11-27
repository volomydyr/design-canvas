#!/usr/bin/env node
/**
 * design-canvas — read the team's comments from a shared canvas page, and answer them there.
 *
 *   node <skill>/tool/review-comments.mjs list   --canvas <page> --file <review.json read from the live page>
 *   node <skill>/tool/review-comments.mjs answer --canvas <page> --file <review.json read from the live page> \
 *          --id p3 --text "Moved it under the table"          (or --answers answers.json holding {"p3": "..."})
 *
 * `--canvas` names the team page, one view of one canvas as review-build.mjs names it: `<slug>` for its explorations,
 * `<slug>--flows` for its User Flows, `<slug>--kinds` for its Grouped Screens. Each page has its own comments.
 *
 * The page built by review-build.mjs saves every comment into `review.json` beside it: the frame, a box in percent
 * of that frame, the words, the author's page id and the time. The agent reads that file off the live page with
 * the Artifact tool (action `read`, `path: "review.json"`) and hands it to this script.
 *
 * `list` prints the comments nobody has answered yet, one per line, and draws each box onto its screenshot as
 * `review/<page>/comments/<id>.png`, so the agent looks at exactly what the reviewer pointed at. Open the picture;
 * the words alone are not the comment.
 *
 * `answer` writes the reply under the comment's pin (`answer: { text, at }`, which the page draws and marks the pin
 * green) into `review/<page>/review.json`, built on the --file given. That file must be the live one, read just
 * now: the agent then publishes only `review.json` to the page, and a publish built on an older copy drops a
 * teammate's newer note.
 *
 * Every run snapshots the file it was handed into `review/<page>/snapshots/` before anything else, and says when the
 * live page changed since the last snapshot. `review/<page>/review.json` is always the newest state the project has
 * seen. See review-store.mjs.
 *
 * The file is input from strangers. Whoever the page is shared with can write any record into review.json, and a
 * comment's id and frame end up in file paths below. A record whose id is not one the page mints (p and a number), whose
 * frame is not a plain name (letters, digits, dash, underscore), or whose box is not four numbers, is refused: named on the screen,
 * left alone on the page, never used here, and the run ends with exit code 1.
 *
 * Nothing here touches the canvas: not its comments file, not its routes, not the declaration. Sharing is a
 * separate loop that ends in the page.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { closeBrowser, launchTracked } from "./browser-lifecycle.mjs";
import { inside, sayRefused, snapshotReview, takeLive, vetComments } from "./review-store.mjs";
import { projectFrom, withoutProject } from "./project-root.mjs";

/* The project this run works on (`--project`, else the git top of the working directory) and its canvas folder. */
const { canvasDir: CANVAS_DIR } = projectFrom();
const argv = withoutProject(process.argv.slice(2));
const mode = argv[0];
const argOf = (name) => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 ? argv[at + 1] : undefined;
};
const fail = (message) => {
  console.error(`review-comments: ${message}`);
  process.exit(1);
};

if (mode !== "list" && mode !== "answer") fail("say list or answer first");
const pageName = argOf("canvas");
if (!pageName || !/^[a-z0-9-]+$/.test(pageName)) fail("name the team page: --canvas <page>, which is <slug> for a canvas's explorations, <slug>--flows for its User Flows or <slug>--kinds for its Grouped Screens");
const file = argOf("file");
if (!file || !existsSync(file)) fail("--file must name the review.json read from the live page just now");
const liveText = readFileSync(file, "utf8");
let review;
try {
  review = JSON.parse(liveText);
} catch {
  fail(`${file} is not valid JSON`);
}
if (!review || !Array.isArray(review.comments)) fail(`${file} holds no comments list`);

const out = path.join(CANVAS_DIR, "review", pageName);
const pagePath = path.join(out, "index.html");
/* The build that makes this page: a page name is the canvas's slug, then `--flows` or `--kinds` for a view other than explorations. */
const [canvasOf, viewOf] = pageName.split("--");
if (!existsSync(pagePath)) fail(`no built page "${pageName}": run review-build.mjs --canvas ${canvasOf}${viewOf ? ` --view ${viewOf}` : ""} first`);
const data = JSON.parse(/<script id="canvas-data" type="application\/json">([\s\S]*?)<\/script>/.exec(readFileSync(pagePath, "utf8"))[1]);
/* Every frame on the page, by the id a comment is filed under: the explorations' sections, or the groups of its one view
   (User Flows or Grouped Screens), whose frames show the picture `pic`. */
const frameOf = new Map([
  ...(data.sections ?? []).flatMap((section) => section.frames.map((frame) => [frame.id, { ...frame, section: section.title }])),
  ...(data.views ?? []).flatMap((view) =>
    view.groups.flatMap((group) => group.nodes.filter((node) => !node.explain).map((node) => [node.id, { ...node, section: `${view.title}, ${group.title}` }])),
  ),
]);

/* Before any record is read for its content: keep what the live page held, and say what moved. */
const relativeTo = path.dirname(CANVAS_DIR);
if (path.resolve(file) === path.resolve(out, "review.json"))
  console.error(
    `review-comments: WARNING --file is the project's own copy (${path.relative(relativeTo, file)}), not the live page. ` +
      `Read review.json off the live page just now (Artifact action read, path review.json) and pass that, or the snapshot proves nothing and a publish can drop a teammate's newer note.`,
  );
takeLive({ who: "review-comments", outDir: out, liveText, source: mode === "list" ? "live" : "live-before-answer", relativeTo });

/* Only records with a plain-name id and frame and a real box are used. */
const { usable, refused } = vetComments(review.comments);
sayRefused("review-comments", refused);
if (refused.length > 0) process.exitCode = 1;

if (mode === "list") {
  const open = usable.filter((comment) => !comment.answer?.text);
  const answered = usable.length - open.length;
  if (open.length === 0) {
    console.log(`no open comments (${answered} answered${refused.length > 0 ? `, ${refused.length} refused` : ""})`);
    process.exit(process.exitCode ?? 0);
  }
  const { chromium } = await import("playwright");
  /* Closed in a finally, and killed with its process group if this run is: see browser-lifecycle.mjs. */
  const browser = await launchTracked(chromium, {}, { who: "review-comments" });
  try {
    const page = await browser.newPage();
    mkdirSync(path.join(out, "comments"), { recursive: true });
    for (const comment of open) {
      const frame = frameOf.get(comment.frame);
      let picture = "(the frame is no longer on the page, so there is no picture)";
      /* A frame shows its own picture (`pic`), which a Grouped Screens copy shares with the flow's frame. */
      const shot = inside(out, "shots", `${frame?.pic ?? comment.frame}.webp`);
      if (frame && existsSync(shot)) {
        const png = await page.evaluate(
          async ({ src, w, h, region, label }) => {
            const image = new Image();
            image.src = src;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(image, 0, 0, w, h);
            const x = (region.x / 100) * w;
            const y = (region.y / 100) * h;
            /* The canvas's own annotation stroke (core/canvas-frame.tsx), so the picture reads like every hand-off. */
            ctx.lineWidth = 4;
            ctx.strokeStyle = "#e11d48";
            ctx.strokeRect(x, y, (region.w / 100) * w, (region.h / 100) * h);
            ctx.font = "bold 22px system-ui, sans-serif";
            const tw = ctx.measureText(label).width;
            ctx.fillStyle = "#e11d48";
            ctx.fillRect(x, Math.max(0, y - 30), tw + 16, 30);
            ctx.fillStyle = "#ffffff";
            ctx.fillText(label, x + 8, Math.max(22, y - 8));
            return canvas.toDataURL("image/png");
          },
          {
            src: `data:image/webp;base64,${readFileSync(shot).toString("base64")}`,
            w: frame.w,
            h: frame.h,
            region: comment.region,
            label: comment.id,
          },
        );
        picture = inside(path.join(out, "comments"), `${comment.id}.png`);
        writeFileSync(picture, Buffer.from(png.split(",")[1], "base64"));
      }
      console.log(
        `${comment.id}  ${frame ? `${frame.section} / ${frame.label}` : comment.frame}  by ${comment.by ?? "unknown"}  ${comment.at ?? ""}\n` +
          `     "${comment.note}"\n     picture: ${path.relative(path.dirname(CANVAS_DIR), picture)}`,
      );
    }
  } finally {
    await closeBrowser(browser);
  }
  console.log(`${open.length} open, ${answered} answered${refused.length > 0 ? `, ${refused.length} refused` : ""}. Author ids are page ids, not names.`);
}

if (mode === "answer") {
  const answers = new Map(
    Object.entries(
      argOf("answers")
        ? JSON.parse(readFileSync(argOf("answers"), "utf8"))
        : argOf("id")
          ? { [argOf("id")]: argOf("text") }
          : fail("give --id and --text, or --answers <file>"),
    ),
  );
  /* A Map, never an object: an id is a stranger's word, and `answers["__proto__"]` on a plain object is not a lookup. */
  const known = new Set(usable.map((comment) => comment.id));
  const unknown = [...answers.keys()].filter((id) => !known.has(id));
  if (unknown.length > 0) fail(`no comment ${unknown.join(", ")} in ${file}${refused.length > 0 ? " (or it was refused above)" : ""}`);
  const empty = [...answers].filter(([, text]) => !String(text ?? "").trim()).map(([id]) => id);
  if (empty.length > 0) fail(`empty answer for ${empty.join(", ")}`);
  const at = new Date().toISOString();
  const comments = review.comments.map((comment) =>
    comment && answers.has(comment.id) && known.has(comment.id)
      ? { ...comment, answer: { text: String(answers.get(comment.id)).trim(), at } }
      : comment,
  );
  mkdirSync(out, { recursive: true });
  const target = path.join(out, "review.json");
  const answeredText = `${JSON.stringify({ ...review, comments }, null, 2)}\n`;
  writeFileSync(target, answeredText);
  const kept = snapshotReview(out, answeredText, "answered");
  console.log(`answered ${[...answers.keys()].join(", ")} in ${path.relative(path.dirname(CANVAS_DIR), target)}${kept.wrote ? ` (snapshot ${path.relative(path.dirname(CANVAS_DIR), kept.file)})` : ""}`);
  console.log(
    `now publish it: Artifact publish, url = the page, file_path ${path.join(out, "index.html")}, root ${out}, ` +
      `files {"review.json": "review.json"} and nothing else, so the pictures and the page stay as they are. ` +
      `If the publish is refused the page moved: read its review.json again and run answer again, on that file`,
  );
}
