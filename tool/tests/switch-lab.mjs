/**
 * The switch-speed lab, for the switch browser test (switch-fast.test.mjs) and the measurements beside it: canvases `s<N>` of N
 * invented screens for each size asked (four in five on desktop, one in five on a phone, in flows of ten screens with a few
 * branches, so User Flows and Grouped Screens both draw them) and a small canvas `mini` for a canvas switch. Every frame has its
 * full picture and its quarter-scale small copy, as a capture writes them (a CDP screenshot, WebP at 92), drawn from a few dozen
 * invented pages and hard-linked under each frame's id, and a review's history of notes per canvas (one and a half per screen, most approved).
 *
 * `buildSwitchLab({ out, sizes })` replaces `out`. Serve it with CANVAS_ANSWERS_FILE=<out>/machine/answers.json.
 */
import { linkSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export async function buildSwitchLab({ out, sizes = [100, 300, 1000] }) {
const LAB = path.resolve(out);
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
const dc = path.join(LAB, "design-canvas");
rmSync(LAB, { recursive: true, force: true });
mkdirSync(path.join(dc, "project"), { recursive: true });
mkdirSync(path.join(LAB, "pool"), { recursive: true });
writeFileSync(path.join(LAB, "package.json"), JSON.stringify({ name: "switch-lab", private: true }));
writeFileSync(path.join(dc, "settings.json"), JSON.stringify({ appUrl: "http://localhost:3999" }));

/* ------------------------------------------------------------ the picture pool */
const WORDS = ["Orders", "Invoices", "Customers", "Reports", "Settings", "Inbox", "Projects", "Tasks", "Calendar", "Files", "Team", "Billing"];
const HUES = [205, 160, 28, 265, 340, 120, 190, 45];
const page = (kind, i, w, h) => {
  const hue = HUES[i % HUES.length];
  const title = `${WORDS[i % WORDS.length]} ${kind === "phone" ? "" : "overview"}`;
  const rows = Math.floor((h - 160) / 44);
  const list = Array.from({ length: rows }, (_, r) =>
    `<div class="r"><span class="d" style="background:hsl(${(hue + r * 17) % 360} 55% 60%)"></span><b>${WORDS[(i + r) % WORDS.length]} item ${r + 1}</b><span class="m">Updated ${(r % 12) + 1} days ago by Sam Lee</span><span class="p">$${(r * 37 + i * 11) % 900}.00</span></div>`,
  ).join("");
  const side = kind === "phone" ? "" : `<aside>${WORDS.map((one) => `<div>${one}</div>`).join("")}</aside>`;
  return `<html><head><style>
    body{margin:0;font:15px system-ui;background:#f5f6f7;color:#1d2328;width:${w}px;height:${h}px;overflow:hidden;display:flex;flex-direction:column}
    header{height:64px;flex:none;background:hsl(${hue} 45% 32%);color:#fff;display:flex;align-items:center;padding:0 24px;font-size:20px;font-weight:600}
    main{flex:1;display:flex;min-height:0}
    aside{width:220px;background:#fff;border-right:1px solid #dde1e4;padding:16px}
    aside div{padding:9px 12px;border-radius:6px;color:#3b444b}
    aside div:nth-child(${(i % 6) + 1}){background:hsl(${hue} 60% 92%);color:hsl(${hue} 50% 30%);font-weight:600}
    section{flex:1;padding:24px;min-width:0}
    .r{display:flex;gap:14px;align-items:center;height:43px;border-bottom:1px solid #e3e6e8;white-space:nowrap;overflow:hidden}
    .d{width:22px;height:22px;border-radius:50%;flex:none}.m{color:#5a636b;flex:1;overflow:hidden;text-overflow:ellipsis}.p{font-variant-numeric:tabular-nums}
  </style></head><body><header>${title}</header><main>${side}<section>${list}</section></main></body></html>`;
};
const SIZES = {
  desktop: [[1440, 900], [1440, 900], [1440, 900], [1440, 1600]],
  phone: [[390, 844], [390, 844], [390, 1400]],
};
const pool = { desktop: [], phone: [] };
const browser = await chromium.launch();
try {
  const tab = await browser.newPage();
  const cdp = await tab.context().newCDPSession(tab);
  const shoot = async (w, h, at) => {
    const { data } = await cdp.send("Page.captureScreenshot", { format: "webp", quality: 92, clip: { x: 0, y: 0, width: w, height: h, scale: at } });
    return Buffer.from(data, "base64");
  };
  for (const kind of ["desktop", "phone"]) {
    const count = kind === "desktop" ? 32 : 16;
    for (let i = 0; i < count; i += 1) {
      const [w, h] = SIZES[kind][i % SIZES[kind].length];
      await tab.setViewportSize({ width: w, height: h });
      await tab.setContent(page(kind, i, w, h));
      const full = path.join(LAB, "pool", `${kind}-${i}.webp`);
      const small = path.join(LAB, "pool", `${kind}-${i}-small.webp`);
      writeFileSync(full, await shoot(w, h, 1));
      writeFileSync(small, await shoot(w, h, 0.25));
      pool[kind].push({ full, small, w, h });
    }
  }
} finally {
  await browser.close();
}

/* ------------------------------------------------------------ the canvases */
const KINDS = ["Pages", "Forms", "Lists", "Dialogs", "Settings"];
const declare = (slug, total) => {
  const flows = [];
  const shots = [];
  mkdirSync(path.join(dc, "shots", slug, "small"), { recursive: true });
  let made = 0;
  for (let f = 0; made < total; f += 1) {
    const device = f % 5 === 4 ? "phone" : "desktop";
    const size = Math.min(10, total - made);
    const screens = [];
    for (let s = 0; s < size; s += 1) {
      made += 1;
      const id = `${slug}-f${f}-s${s}`;
      const kind = KINDS[(f + s) % KINDS.length];
      screens.push({ id, label: `${WORDS[(f + s) % WORDS.length]} step ${s + 1}`, note: `Screen ${s + 1} of flow ${f + 1}`, route: `/f${f}/s${s}`, kind, ...(device === "phone" ? { device } : {}), source: [`app/f${f}/s${s}/page.tsx`] });
      const picture = pool[device][(f * 7 + s) % pool[device].length];
      linkSync(picture.full, path.join(dc, "shots", slug, `${id}.webp`));
      linkSync(picture.small, path.join(dc, "shots", slug, "small", `${id}.webp`));
      shots.push({
        screenId: id,
        url: `http://localhost:3999/f${f}/s${s}`,
        file: `design-canvas/shots/${slug}/${id}.webp`,
        w: picture.w,
        h: picture.h,
        bytes: 1,
        capturedAt: "2026-11-20T08:00:00.000Z",
        claims: [{ claim: "the page drew", met: true }],
        stable: true,
        tries: 1,
        hash: `h${slug}${f}x${s}`,
        small: { w: Math.round(picture.w / 4), h: Math.round(picture.h / 4) },
      });
    }
    const edges = [];
    for (let s = 1; s < screens.length; s += 1) {
      /* Mostly a chain, with a branch every few steps. */
      const from = s % 4 === 0 && s > 1 ? screens[s - 2].id : screens[s - 1].id;
      edges.push({ from, to: screens[s].id, label: `Presses ${WORDS[s % WORDS.length]}`, ...(s % 4 === 0 ? { kind: "branch" } : {}) });
    }
    flows.push({ id: `f${f}`, title: `${WORDS[f % WORDS.length]} journey ${f + 1}`, note: `Flow ${f + 1}`, screens, edges });
  }
  writeFileSync(path.join(dc, "shots", slug, "manifest.json"), JSON.stringify({ contract: "design-canvas/shots@1", capturedAt: "2026-11-20T08:00:00.000Z", viewport: { w: 1440, h: 900 }, shots }, null, 1));
  return {
    title: `Lab of ${total} screens`,
    note: `${total} invented screens`,
    viewport: { w: 1440, h: 900 },
    devices: { phone: { w: 390, h: 844 } },
    frameScale: 0.8,
    kinds: KINDS.map((id) => ({ id, whatBelongs: `${id} of the invented app` })),
    flows,
  };
};
const canvases = Object.fromEntries([...sizes.map((n) => [`s${n}`, declare(`s${n}`, n)]), ["mini", declare("mini", 6)]]);
writeFileSync(
  path.join(dc, "project", "flows.ts"),
  `/* The switch-speed lab: invented screens only. */\nexport const CANVASES = ${JSON.stringify(canvases, null, 1)};\n`,
);
writeFileSync(path.join(dc, "project", "states.ts"), `export const CANVAS_STATES = [] as const;\nexport function applyCanvasState(state: string | null) {\n  return { state, known: state === null };\n}\n`);

/* A few worked notes on s300, so pins and the review row are part of what is drawn. */
process.env.CANVAS_ANSWERS_FILE = path.join(LAB, "machine", "answers.json");
const { commentPaths, writeCommentFile } = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
for (const slug of sizes.map((n) => `s${n}`)) {
  const ids = canvases[slug].flows.flatMap((flow) => flow.screens.map((one) => one.id));
  /* A review's history, as a real canvas gathers it over rounds: one and a half notes per screen, most approved, some waiting
     for the reviewer, a few still with the agent, filed under their flow as the page files them. */
  const homes = canvases[slug].flows.flatMap((flow) => flow.screens.map((one) => ({ screenId: one.id, flowId: flow.id })));
  mkdirSync(path.join(dc, "comments", slug), { recursive: true });
  const comments = Array.from({ length: Math.round(homes.length * 1.5) }, (_, n) => {
    const { screenId, flowId } = homes[(n * 7) % homes.length];
    const image = `design-canvas/comments/${slug}/c${n + 1}.png`;
    linkSync(path.join(dc, "shots", slug, "small", `${screenId}.webp`), path.join(LAB, image));
    const state = n % 10 < 7 ? "approved" : n % 10 < 9 ? "review" : "waiting";
    return {
      id: `c${n + 1}`,
      kind: "note",
      flowId,
      screenId,
      label: screenId,
      route: "/",
      state: null,
      region: { xPct: 10 + (n % 4) * 20, yPct: 20 + (n % 3) * 20, wPct: 20, hPct: 12 },
      image,
      note: `Make the list easier to scan (${n + 1})`,
      createdAt: "2026-11-20T08:00:00.000Z",
      handedOffAt: "2026-11-20T08:01:00.000Z",
      ...(state === "waiting" ? {} : { consumedAt: "2026-11-20T08:30:00.000Z", answer: { text: "The rows now have more room", at: "2026-11-20T08:30:00.000Z" } }),
      ...(state === "approved" ? { approvedAt: "2026-11-20T08:40:00.000Z" } : {}),
    };
  });
  await writeCommentFile(commentPaths(dc, slug), { comments, maxId: comments.length, viewedAt: "2026-11-20T09:00:00.000Z" });
}
return { canvases };
}
