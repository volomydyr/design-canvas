/**
 * The lab canvas the pin and review row browser tests run on (open-pin-landing.test.mjs, review-row-walk.test.mjs): the skill's
 * current-schema sample (tool/tests/fixtures/design-sample-current/) with a tablet frame, a second phone frame and a long desktop
 * page added, the setup cleanup's sample items, and about sixty notes spread over Grouped Screens, User Flows, Exploration,
 * Design System and Cleanup, on desktop, tablet and phone, in every state: waiting for the agent, in review, in review with options,
 * approved while the review runs, dismissed and back with the agent, holding the agent's question, kept for the walk, and worked
 * by removing their own screen.
 *
 * `buildLabCanvas({ out })` writes it into `out` (its design-canvas/ and machine/ folders are replaced) and returns the notes it
 * wrote. `reviewing: false` leaves every note waiting for the agent, so no review row shows. `queues: true` also has screens waiting
 * as new and as changed (a changed screen has no note of its own, so that frame carries none). Serve it with the skill's own server,
 * the review file signed with the lab's own key: CANVAS_ANSWERS_FILE=<out>/machine/answers.json.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export async function buildLabCanvas({ out, reviewing = true, queues = false }) {
const OUT = path.resolve(out);
const FIXTURE = path.join(SKILL, "tool", "tests", "fixtures", "design-sample-current", "design-canvas");
const CANVAS = path.join(OUT, "design-canvas");
/* ------------------------------------------------------------------ the copy */
for (const sub of ["design-canvas", "machine"]) rmSync(path.join(OUT, sub), { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
cpSync(FIXTURE, CANVAS, { recursive: true });
rmSync(path.join(CANVAS, "comments"), { recursive: true, force: true });
rmSync(path.join(CANVAS, "rounds"), { recursive: true, force: true });
mkdirSync(path.join(CANVAS, "generated"), { recursive: true });
/* The setup cleanup's sample items, as components.mjs audit writes them. */
const cleanupSample = path.join(SKILL, "tool", "design-ref", "cleanup-sample");
cpSync(path.join(cleanupSample, "cleanup.json"), path.join(CANVAS, "generated", "cleanup.json"));
mkdirSync(path.join(CANVAS, "shots", "_cleanup"), { recursive: true });
for (const file of ["copies-sample-0.png", "copies-sample-1.png"]) cpSync(path.join(cleanupSample, file), path.join(CANVAS, "shots", "_cleanup", file));
const cleanupItems = JSON.parse(readFileSync(path.join(CANVAS, "generated", "cleanup.json"), "utf8")).items.map((one) => one.id);

/* ------------------------------------------------------------------ more frames: tablet, a second phone, a long page */
const flowsFile = path.join(CANVAS, "project", "flows.ts");
let flows = readFileSync(flowsFile, "utf8");
flows = flows.replace("devices: { phone: { w: 390, h: 844 } },", "devices: { phone: { w: 390, h: 844 }, tablet: { w: 1024, h: 768 } },");
const extra = `        {
          id: "item-list-tablet",
          label: "Items",
          note: "Every item, newest first",
          route: "/items",
          kind: "Lists",
          device: "tablet",
          twin: "item-list",
          source: ["app/items/page.tsx"],
        },
        {
          id: "home-phone",
          label: "Home",
          note: "The first page after signing in",
          route: "/home",
          kind: "Pages",
          device: "phone",
          source: ["app/home/page.tsx"],
        },
        {
          id: "item-history",
          label: "Item history",
          note: "Every change to an item, oldest first",
          route: "/items/1/history",
          kind: "Pages",
          source: ["app/items/[id]/history/page.tsx"],
        },
`;
const anchor = `        {
          id: "item-list-phone",`;
if (!flows.includes(anchor)) throw new Error("the sample's declaration changed: item-list-phone not found");
flows = flows.replace(anchor, `${extra}${anchor}`);
flows = flows.replace(`{ from: "item-detail", to: "item-edit", label: "Presses Edit" },`, `{ from: "item-detail", to: "item-edit", label: "Presses Edit" },\n        { from: "item-detail", to: "item-history", label: "Presses History" },`);
writeFileSync(flowsFile, flows);

const manifestFile = path.join(CANVAS, "shots", "sample", "manifest.json");
const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
const shotOf = (id) => manifest.shots.find((one) => one.screenId === id);
/* A frame's picture is served by its id (`<id>.webp`): the new frame gets a copy of its own. */
const copyShot = (from, to, extra = {}) => {
  const was = shotOf(from);
  const { small: _small, ...rest } = was;
  cpSync(path.join(CANVAS, "shots", "sample", `${from}.webp`), path.join(CANVAS, "shots", "sample", `${to}.webp`));
  manifest.shots.push({ ...rest, screenId: to, file: `design-canvas/shots/sample/${to}.webp`, hash: `${was.hash}-${to}`, origins: [], ...extra });
};
copyShot("item-list", "item-list-tablet", { w: 1024, h: 768 });
copyShot("item-list-phone", "home-phone");

/* A long page: a tall picture of numbered rows, drawn by the browser the skill's tests already use. */
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 4200 }, deviceScaleFactor: 1 });
  const rows = Array.from({ length: 70 }, (_, i) => `<div class="row"><b>Change ${i + 1}</b><span>Edited the price and the description</span></div>`).join("");
  await page.setContent(
    `<html><body style="margin:0;font:16px system-ui;background:#f6f7f8;color:#1d2328"><header style="height:96px;background:#fff;border-bottom:1px solid #dde;display:flex;align-items:center;padding:0 48px;font-size:28px;font-weight:600">Item history</header>` +
      `<style>.row{display:flex;gap:24px;align-items:center;height:56px;margin:0 48px;border-bottom:1px solid #e3e6e8}.row span{color:#5a636b}</style>${rows}</body></html>`,
  );
  /* Frames are served as WebP: the browser draws its own picture into one. */
  /* A tall picture can fail to capture on a busy machine: tried again before giving up. */
  let png = null;
  for (let attempt = 0; !png; attempt += 1) {
    try {
      png = await page.screenshot({ fullPage: false });
    } catch (error) {
      if (attempt >= 2) throw error;
      await page.waitForTimeout(500);
    }
  }
  const webp = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext("2d").drawImage(image, 0, 0);
    return canvas.toDataURL("image/webp", 0.9).split(",")[1];
  }, png.toString("base64"));
  writeFileSync(path.join(CANVAS, "shots", "sample", "item-history.webp"), Buffer.from(webp, "base64"));
} finally {
  await browser.close();
}
const { small: _small, ...base } = shotOf("item-detail");
manifest.shots.push({ ...base, screenId: "item-history", file: "design-canvas/shots/sample/item-history.webp", w: 1440, h: 4200, hash: "lab-item-history", origins: [] });
writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);

/* ------------------------------------------------------------------ the notes */
const FRAMES = [
  ["welcome", "sign-in"], ["sign-in", "sign-in"], ["sign-in-error", "sign-in"], ["home", "sign-in"], ["item-list", "items"],
  ["item-list-empty", "items"], ["item-detail", "items"], ["item-edit", "items"], ["item-list-phone", "items"], ["home-phone", "items"],
  ["item-list-tablet", "items"], ["item-history", "items"], ["list-cards", "list-layout"], ["list-compact", "list-layout"],
];
const STATES = ["review", "waiting", "approved", "question", "review", "kept", "options", "dismissed", "review", "approved"];
const PLACES = [
  ["top", { xPct: 12, yPct: 4, wPct: 30, hPct: 6 }],
  ["middle", { xPct: 40, yPct: 45, wPct: 25, hPct: 8 }],
  ["bottom", { xPct: 60, yPct: 94, wPct: 25, hPct: 5 }],
  ["low", { xPct: 20, yPct: 80, wPct: 30, hPct: 6 }],
];
const at = (n) => new Date(Date.UTC(2026, 10, 1, 8, n)).toISOString();
const listed = [];
const record = (canvas, id, screenId, flowId, state, place, region, n) => {
  const base = {
    id,
    kind: "note",
    flowId,
    screenId,
    label: screenId,
    route: `/${screenId}`,
    state: null,
    region,
    image: `design-canvas/comments/${canvas}/${id}.png`,
    note: `Note ${id} on ${screenId}, ${place}`,
    createdAt: at(n),
    handedOffAt: at(n + 1),
  };
  const answer = { text: `Done for ${id}`, at: at(n + 2) };
  /* A round's answer is its words, as the product writes it (`CanvasComment.history`). */
  const earlier = [{ note: `Earlier words of ${id}`, at: at(n - 1), answer: "First try" }];
  const byState = {
    waiting: {},
    review: { consumedAt: at(n + 2), answer },
    approved: { consumedAt: at(n + 2), answer, approvedAt: at(n + 3) },
    question: { question: { text: `Which one do you mean in ${id}?`, at: at(n + 2) } },
    kept: { history: earlier, walkKeptAt: at(n + 3) },
    options: { consumedAt: at(n + 2), answer: { ...answer, options: ["The first way", "The second way"] } },
    dismissed: { history: earlier },
    removed: { consumedAt: at(n + 2), answer, removedAt: at(n + 2) },
  };
  listed.push({ id, canvas, screenId, state, place });
  return { ...base, ...byState[state] };
};

const sample = [];
let n = 0;
for (let round = 0; round < 3; round += 1)
  for (const [screenId, flowId] of FRAMES.filter(([id]) => !queues || id !== "item-list-empty")) {
    n += 1;
    const [place, region] = PLACES[(n + round) % PLACES.length];
    sample.push(record("sample", `c${n}`, screenId, flowId, reviewing ? STATES[n % STATES.length] : "waiting", place, region, n * 5));
  }
/* Two notes worked by removing their own screen. */
for (const gone of reviewing ? ["item-archive", "item-compare"] : []) {
  n += 1;
  sample.push(record("sample", `c${n}`, gone, "items", "removed", "middle", PLACES[1][1], n * 5));
}
const system = [];
let m = 0;
for (const [screenId, flowId] of [["system:button", "system"], ["system:icon-button", "system"], ...cleanupItems.map((one) => [`cleanup:${one}`, "cleanup"])])
  for (const state of reviewing ? ["review", "waiting", "approved"] : ["waiting"]) {
    m += 1;
    system.push(record("design-system", `c${m}`, screenId, flowId, state, "middle", PLACES[(m % 3)][1], 600 + m * 5));
  }

/* Pictures: each note's frame picture, as the page would have saved it (the outline itself does not matter here). */
const pictureOf = (screenId) => {
  const shot = shotOf(screenId);
  return shot ? path.join(OUT, shot.file) : path.join(CANVAS, "shots", "sample", "home.webp");
};
for (const [canvas, list] of [["sample", sample], ["design-system", system]]) {
  mkdirSync(path.join(CANVAS, "comments", canvas), { recursive: true });
  for (const one of list) cpSync(pictureOf(one.screenId), path.join(CANVAS, "comments", canvas, `${one.id}.png`));
}

const before = process.env.CANVAS_ANSWERS_FILE;
process.env.CANVAS_ANSWERS_FILE = path.join(OUT, "machine", "answers.json");
try {
  const { commentPaths, writeCommentFile } = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
  await writeCommentFile(commentPaths(CANVAS, "sample"), {
    comments: sample,
    ...(queues ? { waiting: { "item-list-empty": "changed", welcome: "new", "home-phone": "new" }, viewedAt: "2026-11-01T07:00:00.000Z" } : {}),
  });
  await writeCommentFile(commentPaths(CANVAS, "design-system"), { comments: system });
} finally {
  if (before === undefined) delete process.env.CANVAS_ANSWERS_FILE;
  else process.env.CANVAS_ANSWERS_FILE = before;
}
writeFileSync(path.join(OUT, "lab-notes.json"), `${JSON.stringify(listed, null, 1)}\n`);
return { sample, system, listed, hasSystem: existsSync(path.join(CANVAS, "shots", "_system", "manifest.json")) };
}
