/**
 * The Design System on the web beyond Next (PLAN.md W.6):
 *   - the specimen page reads no router: core/system-specimen.tsx takes its sets and its not-found answer from the page that draws
 *     it (Next's stub hands it Next's), else reads them from the address; Next's stub, an older stub and the page slot of a React
 *     app outside Next (stubs/web/canvas-page.tsx) draw the same page
 *   - a specimen drawn in the app's page slot (`?design-canvas-system=`) that never appears is said quickly, naming the slot
 *   - an app whose parts are cut from its screens (a plain HTML app: `specimen: "cuts"`) has no specimen page: each control's
 *     states are taken on its own screen, opened as the capture opens it (storage, clock, touch, steps), the part found there by
 *     what the screen recorded, and a row shot in place reads "None" where a state draws nothing new
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

import { NO_SKILL_DEPS, SKILL, TOOL } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `canvas-system-web-${name}-`));
  made.push(dir);
  return dir;
};
const read = (...parts) => readFileSync(path.join(SKILL, ...parts), "utf8");
const esbuild = () => createRequire(path.join(SKILL, "package.json"))("esbuild");

/** A TypeScript module of the skill's core, bundled for node and imported. */
async function coreModule(name) {
  const dir = scratch("core");
  const file = path.join(dir, `${name}.mjs`);
  await esbuild().build({ entryPoints: [path.join(SKILL, "core", `${name}.ts`)], bundle: true, format: "esm", platform: "node", outfile: file, logLevel: "silent" });
  return import(pathToFileURL(file).href);
}

/** A tool run against `root`, killed past `limit` ms: `{ code, text, ms }`. */
const runTool = (args, root, limit = 90_000) =>
  new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [...args, "--project", root], { env: { ...process.env, CANVAS_ANSWERS_FILE: path.join(root, "answers.json") } });
    let text = "";
    child.stdout.on("data", (chunk) => (text += chunk));
    child.stderr.on("data", (chunk) => (text += chunk));
    child.on("close", (code) => resolve({ code, text, ms: Date.now() - started }));
    setTimeout(() => child.kill("SIGKILL"), limit).unref();
  });

/** A local server answering from a table of paths (query left out) to `[type, body]`, or a function of the request. */
async function serve(answer) {
  const server = http.createServer((request, response) => {
    const found = typeof answer === "function" ? answer(request) : answer[new URL(request.url, "http://x").pathname];
    if (!found) {
      response.statusCode = 404;
      response.end("not found");
      return;
    }
    response.setHeader("content-type", found[0]);
    response.end(found[1]);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

/* ------------------------------------------------------------------ the specimen reads no router */

test("the specimen imports no router: Next's stub hands it Next's set and not-found answer, and the page slot draws it", () => {
  const core = read("core", "system-specimen.tsx");
  assert.doesNotMatch(core, /from\s+["']next\//, "a Vite or plain React build cannot resolve Next's router");
  const stub = read("stubs", "app-design-canvas-system-page.tsx");
  assert.match(stub, /import \{ notFound, useParams \} from "next\/navigation";/);
  assert.match(stub, /<SystemSpecimen system=\{SYSTEM\} ids=\{params\?\.set \?\? ""\} notFound=\{notFound\} \/>/);
  /* Drawn inside the layout most pages share, and Next's not-found answered before that layout, which may wait on the app's data. */
  assert.match(stub, /<SpecimenFrame>\s*<SystemSpecimen/);
  assert.match(stub, /if \(canvasHidden\(\)\) notFound\(\);\n  return \(/);
  const page = read("stubs", "web", "canvas-page.tsx");
  assert.match(page, /import \{ SystemSpecimen \} from "\.\.\/core\/system-specimen";/);
  assert.match(page, /<SystemSpecimen system=\{SYSTEM\} ids=\{specimen\} \/>/);
});

test("the specimen's two addresses are read the same way: its route, the page slot's query, a hash router's query", async () => {
  const { specimenIdsOf, specimenCellOf } = await coreModule("system");
  const at = (href) => {
    const url = new URL(href, "http://app.test");
    return { pathname: url.pathname, search: url.search, hash: url.hash };
  };
  assert.equal(specimenIdsOf(at("/design-canvas/system/button%2Cinput")), "button%2Cinput", "Next's route, as its params carry it");
  assert.equal(specimenIdsOf(at("/design-canvas/system/_?cell=b%2Fr%2Fc")), "_");
  assert.equal(specimenIdsOf(at("/?design-canvas-system=button,input")), "button,input");
  assert.equal(specimenIdsOf(at("/app/?design-canvas-system=_&cell=x")), "_");
  assert.equal(specimenIdsOf(at("/#/?design-canvas-system=chip")), "chip", "a hash router keeps its query after #/");
  assert.equal(specimenIdsOf(at("/settings?explore=a/b/c")), null);
  assert.equal(specimenCellOf(at("/?design-canvas-system=a&cell=variants%2Fone%2Fdefault")), "variants/one/default");
  assert.equal(specimenCellOf(at("/design-canvas/system/a")), null);
});

test("a row taken in place on its screen reads None where a state draws nothing new; a row cut from its screen does not", async () => {
  const { layoutSystem } = await coreModule("system");
  const columns = [{ id: "default", label: "Default" }, { id: "hover", label: "Hover" }, { id: "focus", label: "Focus" }];
  /* Row "two" has a Hover, so the column is on the sheet; row "one" has none. */
  const set = (id, resting) => ({
    id,
    name: id,
    group: "Buttons",
    source: "app.css",
    blocks: [
      {
        id: "variants",
        title: "Variants",
        rows: [{ id: "one", label: "One" }, { id: "two", label: "Two" }],
        columns,
        cells: {
          "variants/one/default": resting,
          "variants/one/focus": { w: 60, h: 30, hash: "f" },
          "variants/two/default": { w: 60, h: 30, hash: "d2", from: "home/home.webp", inPlace: true },
          "variants/two/hover": { w: 60, h: 30, hash: "h2", from: "home/home.webp", inPlace: true },
          "variants/two/focus": { w: 60, h: 30, hash: "f2", from: "home/home.webp", inPlace: true },
        },
      },
    ],
  });
  const nonesOf = (resting) => layoutSystem({ builtAt: "", sets: [set("btn", resting)] }).sections[0].sets[0].blocks[0].nones.length;
  assert.equal(nonesOf({ w: 60, h: 30, hash: "d", from: "home/home.webp", inPlace: true }), 0, "a state that drew nothing new is left empty, never labelled None");
  assert.equal(nonesOf({ w: 60, h: 30, hash: "d", from: "home/home.webp" }), 0, "cut from its screen: its other states are unseen, never None");
  assert.equal(nonesOf({ w: 60, h: 30, hash: "d" }), 0, "drawn by the app alone: no None either");
});

/** The skill's core and one stub laid out as a project's design-canvas/ folder, with a declaration of two sets. */
function specimenProject() {
  const dir = scratch("specimen");
  const canvas = path.join(dir, "design-canvas");
  mkdirSync(path.join(canvas, "core"), { recursive: true });
  for (const file of ["types.ts", "system.ts", "system-specimen.tsx"]) cpSync(path.join(SKILL, "core", file), path.join(canvas, "core", file));
  mkdirSync(path.join(canvas, "project"), { recursive: true });
  mkdirSync(path.join(canvas, "generated"), { recursive: true });
  cpSync(path.join(SKILL, "stubs", "web", "canvas-page.tsx"), path.join(canvas, "project", "canvas-page.tsx"));
  writeFileSync(path.join(canvas, "project", "states.ts"), "export const canvasPinsAllowed = () => true;\n");
  writeFileSync(path.join(canvas, "generated", "explore.tsx"), "export const OPTIONS: Record<string, any> = {};\n");
  writeFileSync(
    path.join(canvas, "project", "system.tsx"),
    `import type { SystemDeclaration } from "../core/system";
const set = (id: string) => ({
  id, name: id, group: "Buttons", source: \`components/\${id}.tsx\`,
  blocks: [{ id: "variants", title: "Variants", rows: [{ id: "one", label: "One" }, { id: "two", label: "Two" }],
    columns: [{ id: "default", label: "Default" }, { id: "hover", label: "Hover", force: "hover" as const }],
    render: (row: string) => <button className={\`btn \${row}\`}>{id} {row}</button> }],
});
export const SYSTEM: SystemDeclaration = { sets: [set("a"), set("b"), set("c")] };
`,
  );
  /* Next's router as the Next stub reads it: the route's segment as written, and the not-found answer as a throw. */
  writeFileSync(
    path.join(dir, "next-navigation.ts"),
    `export function useParams() { const m = /\\/design-canvas\\/system\\/([^/?#]+)/.exec(window.location.pathname); return { set: m ? m[1] : undefined }; }
export function notFound(): never { throw new Error("NEXT_NOT_FOUND"); }
`,
  );
  const stubDir = path.join(dir, "app", "design-canvas", "system", "[set]");
  mkdirSync(stubDir, { recursive: true });
  cpSync(path.join(SKILL, "stubs", "app-design-canvas-system-page.tsx"), path.join(stubDir, "page.tsx"));
  /* The frame the page draws the parts inside, as the installer puts it before system-generate.mjs writes the app's own. */
  cpSync(path.join(SKILL, "stubs", "generated-system-frame.starter.tsx"), path.join(canvas, "generated", "system-frame.tsx"));
  /* The stub an older install keeps (the installer never overwrites a project's page): the specimen alone, nothing handed. */
  writeFileSync(
    path.join(stubDir, "older-page.tsx"),
    'import { SystemSpecimen } from "../../../../design-canvas/core/system-specimen";\nimport { SYSTEM } from "../../../../design-canvas/project/system";\n\nexport default function DesignCanvasSystemPage() {\n  return <SystemSpecimen system={SYSTEM} />;\n}\n',
  );
  return { dir, canvas, stubDir };
}

/** One entry rendered in a page, bundled with the skill's React; `define` sets the build's environment. */
async function pageBundle(dir, name, entry, { platform = "browser", env = "development" } = {}) {
  const file = path.join(dir, `${name}.entry.tsx`);
  writeFileSync(file, entry);
  const out = path.join(dir, `${name}.${platform === "node" ? "cjs" : "js"}`);
  await esbuild().build({
    entryPoints: [file],
    bundle: true,
    outfile: out,
    platform,
    format: platform === "node" ? "cjs" : "iife",
    jsx: "automatic",
    alias: { "next/navigation": path.join(dir, "next-navigation.ts") },
    nodePaths: [path.join(SKILL, "node_modules")],
    define: { "process.env.NODE_ENV": JSON.stringify(env) },
    logLevel: "silent",
  });
  return out;
}

test("Next's stub, an older stub and the page slot draw the same specimen once it is ready", { skip: NO_SKILL_DEPS }, async () => {
  const { dir, stubDir } = specimenProject();
  const mount = (component, importLine) => `import { createRoot } from "react-dom/client";\n${importLine}\ncreateRoot(document.getElementById("root")!).render(${component});\n`;
  const rel = (to) => `./${path.relative(dir, to).split(path.sep).join("/")}`;
  const bundles = {
    next: await pageBundle(dir, "next", mount("<Page />", `import Page from ${JSON.stringify(rel(path.join(stubDir, "page.tsx")))};`)),
    older: await pageBundle(dir, "older", mount("<Page />", `import Page from ${JSON.stringify(rel(path.join(stubDir, "older-page.tsx")))};`)),
    slot: await pageBundle(dir, "slot", mount("<CanvasPage><p>the app's page</p></CanvasPage>", 'import { CanvasPage } from "./design-canvas/project/canvas-page";')),
  };
  const { server, url } = await serve((request) => {
    const which = new URL(request.url, "http://x").searchParams.get("bundle");
    if (request.url.startsWith("/bundle/")) return ["text/javascript", readFileSync(bundles[request.url.slice(8)], "utf8")];
    return ["text/html", `<!doctype html><html><body><div id="root"></div><script src="/bundle/${which}"></script></body></html>`];
  });
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const drawn = async (address, bundle) => {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${url}${address}${address.includes("?") ? "&" : "?"}bundle=${bundle}`);
      await page.waitForSelector("[data-system-ready]", { state: "attached", timeout: 10_000 });
      const html = await page.$eval("main", (el) => el.outerHTML);
      await page.close();
      assert.deepEqual(errors, [], bundle);
      return html;
    };
    const next = await drawn("/design-canvas/system/a%2Cc", "next");
    assert.match(next, /data-system-set="a"/);
    assert.match(next, /data-system-set="c"/);
    assert.doesNotMatch(next, /data-system-set="b"/);
    assert.match(next, /data-system-cell="variants\/two\/hover"/);
    assert.match(next, /"variants\/one\/hover":"hover"/, "the cells' forced states in the declaration the capture reads");
    assert.equal(await drawn("/design-canvas/system/a%2Cc", "older"), next, "an older stub that hands nothing draws the same page");
    assert.equal(await drawn("/?design-canvas-system=a,c", "slot"), next, "the page slot draws the same specimen in the app's page");
    assert.doesNotMatch(await drawn("/?design-canvas-system=_", "slot"), /data-system-set=/, "the listing draws no set");
    /* No address for it: the page slot draws the app's page. */
    const page = await browser.newPage();
    await page.goto(`${url}/settings?bundle=slot`);
    await page.waitForSelector("text=the app's page");
    assert.equal(await page.$("main"), null);
    await page.close();
  } finally {
    await browser.close();
    server.close();
  }
});

test("where the tool must not exist, Next's stub answers with Next's not-found and a page with no router draws nothing", { skip: NO_SKILL_DEPS }, async () => {
  const { dir, stubDir } = specimenProject();
  const rel = (to) => `./${path.relative(dir, to).split(path.sep).join("/")}`;
  const entry = `import { renderToString } from "react-dom/server";
import Page from ${JSON.stringify(rel(path.join(stubDir, "page.tsx")))};
import { SystemSpecimen } from "./design-canvas/core/system-specimen";
import { SYSTEM } from "./design-canvas/project/system";
(globalThis as any).window = { location: { pathname: "/design-canvas/system/a" } };
export const next = () => renderToString(<Page />);
export const bare = () => renderToString(<SystemSpecimen system={SYSTEM} ids="a" />);
`;
  const out = await pageBundle(dir, "hidden", entry, { platform: "node", env: "production" });
  const { next, bare } = createRequire(out)(out);
  assert.throws(next, /NEXT_NOT_FOUND/, "Next's own 404, as before");
  assert.equal(bare(), "", "nothing at all");
});

/* ------------------------------------------------------------------ the page slot's specimen */

test("a specimen the app's page slot never draws is said within the slot's wait, naming the slot, not waited out", { skip: NO_SKILL_DEPS }, async () => {
  const { server, url } = await serve({ "/": ["text/html", "<!doctype html><html><body><main>The app, with no page slot mounted</main></body></html>"] });
  const root = scratch("slot");
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ dependencies: { react: "19.0.0", "react-dom": "19.0.0" } }));
  writeFileSync(path.join(root, "index.html"), "<!doctype html><div id=root></div>\n");
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: url }));
  try {
    const run = await runTool([path.join(TOOL, "system-capture.mjs"), "--lanes", "1"], root, 100_000);
    assert.equal(run.code, 1, run.text);
    assert.match(run.text, /system-capture: nothing was shot: the app drew no Design System specimen at \/\?design-canvas-system=_: its page slot is not mounted/);
    assert.ok(run.ms < 75_000, `said in ${Math.round(run.ms / 1000)}s, not after the four-minute compile wait`);
  } finally {
    server.close();
  }
});

/* ------------------------------------------------------------------ a plain app: states taken in place */

/** The plain app: a product stylesheet and one page whose parts depend on its storage, its clock, touch and a press. */
const APP_CSS = `body{margin:0;font:16px/1.3 sans-serif;background:#fff;color:#111}
main{padding:24px;display:flex;flex-direction:column;align-items:flex-start;gap:16px}
.btn{display:inline-block;padding:8px 14px;border:1px solid #888;background:#eee;color:#111;border-radius:6px;font:inherit}
.btn:hover{background:#cfe0ff}
.btn:focus-visible{outline:3px solid #0a6;outline-offset:2px}
.btn:disabled{opacity:.4}
.btn.primary{background:#0057d9;color:#fff;border-color:#0057d9}
.btn.danger{background:#c00;color:#fff;border-color:#c00}
.chip{display:inline-block;padding:2px 8px;border-radius:10px;background:#ffe9a8}
.card{border:1px solid #ddd;padding:12px;background:#fafafa;width:220px}
.bar{position:sticky;top:0;background:#222;color:#fff;padding:10px 24px}
`;
const APP_HTML = `<!doctype html><html><head><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/app.css"></head><body>
<div class="bar">Plain app</div>
<main>
  <button class="btn primary">Pay</button>
  <button class="btn">Cancel</button>
  <span class="chip">New</span>
  <div class="card"><b>Card</b><p>Words inside a card</p></div>
  <div id="extra"></div>
</main>
<script>
  /* The More button is there only for a seeded, touch-taken page; Delete only on 13 November 2026, after More is pressed. */
  const seeded = localStorage.getItem("seed") === "1" && navigator.maxTouchPoints > 0;
  const now = new Date();
  const day = now.getFullYear() === 2026 && now.getMonth() === 10 && now.getDate() === 13;
  if (seeded) {
    const more = document.createElement("button");
    more.textContent = "More";
    more.onclick = () => {
      if (!day) return;
      const del = document.createElement("button");
      del.className = "btn danger";
      del.textContent = "Delete";
      document.getElementById("extra").append(del);
    };
    document.getElementById("extra").append(more);
  }
</script>
</body></html>`;

test("a plain app's controls get their states taken on their own screens, found by what the screens recorded", { skip: NO_SKILL_DEPS, timeout: 180_000 }, async () => {
  const { server, url } = await serve({ "/": ["text/html", APP_HTML], "/app.css": ["text/css", APP_CSS] });
  try {
    await plainAppRun(url);
  } finally {
    server.close();
  }
});

async function plainAppRun(url) {
  const root = scratch("plain");
  /* A plain app (no package.json, an index.html at its root): its parts are cut from its screens. */
  writeFileSync(path.join(root, "index.html"), APP_HTML);
  writeFileSync(path.join(root, "app.css"), APP_CSS);
  const canvasDir = path.join(root, "design-canvas");
  for (const one of ["project", "generated", "shots/home"]) mkdirSync(path.join(canvasDir, one), { recursive: true });
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl: url, clock: "2026-11-13T18:40:00", devices: { phone: { touch: true } } }));
  writeFileSync(
    path.join(canvasDir, "project", "flows.ts"),
    `export const CANVASES = {
  home: {
    title: "Home",
    viewport: { w: 800, h: 600 },
    devices: { phone: { w: 390, h: 700 } },
    flows: [{ id: "main", title: "Main", screens: [
      { id: "home", title: "Home", route: "/", expect: "Pay" },
      { id: "more", title: "More", route: "/", device: "phone", storage: { local: { seed: "1" } }, steps: [{ click: "More" }], expect: "Delete" },
    ] }],
  },
};
`,
  );
  /* The screens as the capture records them: each picture, and each part's box, words and switches on it. */
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  const boxes = {};
  try {
    const shoot = async (name, { viewport, touch = false, more = false }) => {
      const context = await browser.newContext({ viewport, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
      await context.addInitScript(() => localStorage.setItem("seed", "1"));
      if (more) await context.clock.install({ time: new Date("2026-11-13T18:40:00").getTime() });
      const page = await context.newPage();
      await page.goto(url);
      if (more) await page.getByRole("button", { name: "More" }).click();
      boxes[name] = await page.evaluate(() =>
        Object.fromEntries(
          [...document.querySelectorAll(".btn, .chip, .card")].map((el) => {
            const r = el.getBoundingClientRect();
            return [el.classList.contains("card") ? "Card" : el.textContent.trim(), { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) }];
          }),
        ),
      );
      writeFileSync(path.join(canvasDir, "shots", "home", `${name}.webp`), await page.screenshot({ fullPage: true }));
      await context.close();
    };
    await shoot("home", { viewport: { width: 800, height: 600 } });
    await shoot("more", { viewport: { width: 390, height: 700 }, touch: true, more: true });
  } finally {
    await browser.close();
  }
  const b = boxes.home;
  const d = boxes.more.Delete;
  assert.ok(d, "the Delete button is drawn on the More screen");
  writeFileSync(
    path.join(canvasDir, "shots", "home", "manifest.json"),
    JSON.stringify({
      shots: [
        { screenId: "home", url: "/", file: "home.webp", w: 800, h: 600, drew: { ".btn": { file: "app.css", boxes: [b.Pay, b.Cancel], v: [{ p: { primary: true }, c: ["Pay"], n: 1, b: b.Pay }, { c: ["Cancel"], n: 1, b: b.Cancel }] }, ".chip": { boxes: [b.New], v: [{ c: ["New"], n: 1, b: b.New }] }, ".card": { boxes: [b.Card] } } },
        { screenId: "more", url: "/", file: "more.webp", w: 390, h: 700, drew: { ".btn": { file: "app.css", boxes: [d], v: [{ p: { danger: true }, c: ["Delete"], n: 1, b: d }] } } },
      ],
    }),
  );
  const variant = (id, screen, box) => ({ id, label: id, screens: [screen], replay: false, size: { w: box.w, h: box.h }, from: { canvas: "home", file: `${screen}.webp`, box } });
  writeFileSync(
    path.join(canvasDir, "generated", "system-plan.json"),
    JSON.stringify({
      specimen: "cuts",
      sets: [
        {
          id: "btn",
          name: "Button",
          group: "Buttons",
          source: "app.css",
          part: ".btn",
          columns: ["default", "hover", "focus", "disabled"],
          variants: [variant("primary", "home", b.Pay), variant("default", "home", b.Cancel), variant("danger", "more", d), variant("gone", "home", { x: 5, y: 5, w: 333, h: 77 })],
        },
        { id: "chip", name: "Chip", group: "Badges", source: "app.css", columns: ["default"], variants: [variant("default", "home", b.New)] },
        { id: "card", name: "Card", group: "Cards", source: "app.css", columns: ["default"], variants: [variant("default", "home", b.Card)] },
      ],
    }),
  );
  {
    const run = await runTool([path.join(TOOL, "system-capture.mjs"), "--lanes", "1"], root, 150_000);
    assert.equal(run.code, 0, run.text);
    assert.doesNotMatch(run.text, /#canvas-system|specimen page/, "no specimen page is looked for");
    const manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8"));
    assert.deepEqual(manifest.sets.map((one) => one.id), ["btn", "chip", "card"]);
    assert.equal(manifest.sets[0].part, ".btn", "the part's class, for its chip");
    assert.equal(Object.hasOwn(manifest.sets[1], "part"), false, "a plan set with none has none");
    const btn = manifest.sets.find((one) => one.id === "btn").blocks[0];
    assert.deepEqual(btn.columns.map((one) => one.label), ["Default", "Hover", "Focus", "Disabled"], "the plan's states");
    const cell = (row, column) => btn.cells[`variants/${row}/${column}`];
    for (const row of ["primary", "default", "danger"]) {
      assert.equal(cell(row, "default")?.inPlace, true, `${row}: shot on its screen`);
      assert.ok(cell(row, "focus") && cell(row, "disabled"), `${row}: focus and disabled taken in place`);
      for (const column of ["focus", "disabled"]) assert.notEqual(cell(row, column).hash, cell(row, "default").hash);
    }
    assert.equal(cell("danger", "default").from, "home/more.webp", "found after its screen's storage, clock, touch and press");
    assert.ok(cell("default", "hover"), "a hover that changes the plain button");
    assert.equal(cell("primary", "hover"), undefined, "the primary button's hover draws nothing new: None");
    for (const [side, size] of [["w", b.Pay.w], ["h", b.Pay.h]]) assert.ok(Math.abs(cell("primary", "default")[side] - (size + 12)) <= 1, `tight to the part with its room: ${side} ${cell("primary", "default")[side]} for ${size}`);
    assert.ok(cell("primary", "default").look, "its look at rest, for the capture to tell it from others");
    assert.equal(cell("gone", "default")?.inPlace, undefined, "not found on its screen: cut from its picture");
    assert.equal(cell("gone", "hover"), undefined);
    assert.match(manifest.sets.find((one) => one.id === "btn").failed.find((one) => one.key === "variants/gone/default").why, /its states were not taken on its screen/);
    assert.match(run.text, /btn gone: its states were not taken on its screen home\/home \(nothing on the open screen is 333 by 77\)/);
    for (const id of ["chip", "card"]) {
      const resting = manifest.sets.find((one) => one.id === id).blocks[0].cells["variants/default/default"];
      assert.equal(resting.from, "home/home.webp", `${id}: cut from its screen`);
      assert.equal(resting.inPlace, undefined);
    }
    for (const file of ["variants--primary--default.png", "variants--danger--disabled.png", "variants--gone--default.png"]) assert.ok(existsSync(path.join(canvasDir, "shots", "_system", "btn", file)), file);
    /* Unchanged, a later run opens nothing. */
    const again = await runTool([path.join(TOOL, "system-capture.mjs"), "--skip-unchanged"], root, 60_000);
    assert.equal(again.code, 0, again.text);
    assert.match(again.text, /no part changed since its pictures/);
  }
}

test("a plain app whose plan holds no part yet writes no Design System, so its first build is still to come", { skip: NO_SKILL_DEPS }, async () => {
  const { server, url } = await serve({ "/": ["text/html", APP_HTML], "/app.css": ["text/css", APP_CSS] });
  const root = scratch("empty");
  writeFileSync(path.join(root, "index.html"), APP_HTML);
  mkdirSync(path.join(root, "design-canvas", "generated"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: url }));
  writeFileSync(path.join(root, "design-canvas", "generated", "system-plan.json"), JSON.stringify({ specimen: "cuts", sets: [] }));
  try {
    const run = await runTool([path.join(TOOL, "system-capture.mjs")], root, 60_000);
    assert.equal(run.code, 0, run.text);
    assert.match(run.text, /design system: nothing to photograph yet: the plan holds no part/);
    assert.ok(!existsSync(path.join(root, "design-canvas", "shots", "_system", "manifest.json")), "no manifest: the next build is still the first");
  } finally {
    server.close();
  }
});

/* ------------------------------------------------------------------ a plain app's parts are chosen from its stylesheet page */

test("a page that holds the product's stylesheet gives its classes as parts, and the estimate counts the app's own pages", async () => {
  const root = scratch("generate");
  /* One page: the product's whole stylesheet and its only route. */
  writeFileSync(path.join(root, "index.html"), APP_HTML.replace('<link rel="stylesheet" href="/app.css">', `<style>${APP_CSS}</style>`));
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "shots", "home"), { recursive: true });
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl: "http://127.0.0.1:1" }));
  const pay = { x: 24, y: 64, w: 58, h: 38 };
  const cancel = { x: 24, y: 118, w: 80, h: 38 };
  const chip = { x: 24, y: 172, w: 42, h: 21 };
  const shot = (id) => ({
    screenId: id,
    url: "/",
    file: `${id}.webp`,
    w: 390,
    h: 700,
    drew: {
      ".btn": { file: "index.html", root: "button", paints: true, boxes: [pay, cancel], v: [{ p: { primary: true }, c: ["Pay"], n: 1, b: pay }, { c: ["Cancel"], n: 1, b: cancel }] },
      ".chip": { file: "index.html", root: "span", paints: true, boxes: [chip], v: [{ c: ["New"], n: 1, b: chip }] },
    },
  });
  writeFileSync(path.join(canvasDir, "shots", "home", "manifest.json"), JSON.stringify({ shots: [shot("home"), shot("home-more")] }));
  const generate = (args) => runTool([path.join(TOOL, "system-generate.mjs"), ...args], root, 60_000);
  const estimate = await generate(["--estimate"]);
  assert.equal(estimate.code, 0, estimate.text);
  /* One canvas and none named: the two scopes are one (`sameScopes`), so the estimate gives the one count. */
  assert.match(estimate.text, /both scopes hold the same screens \(home, 2 screens\)/);
  assert.match(estimate.text, /^  about 2 parts/m);
  assert.match(estimate.text, /the app has 1 page; the canvases hold 1 of them/);
  const written = await generate(["--scope", "all"]);
  assert.equal(written.code, 0, written.text);
  const plan = JSON.parse(readFileSync(path.join(canvasDir, "generated", "system-plan.json"), "utf8"));
  assert.equal(plan.specimen, "cuts");
  const btn = plan.sets.find((one) => one.source === "index.html" && one.variants.length === 2);
  assert.ok(btn, written.text);
  assert.deepEqual(btn.columns.slice(0, 3), ["default", "hover", "focus"], "a button's states, taken in place");
  assert.deepEqual(new Set(btn.variants.map((one) => JSON.stringify(one.from?.box))), new Set([pay, cancel].map((box) => JSON.stringify(box))), "each variant cut from where a screen drew it");
  assert.ok(plan.sets.some((one) => one.variants.some((variant) => JSON.stringify(variant.from?.box) === JSON.stringify(chip))), "the chip too");
});

test("a plain app's parts are named and grouped in plain words from what the screens show, never by their class codes", async () => {
  const root = scratch("names");
  const css = [".key", ".seg", ".sp-x", ".tm-row", ".dot", ".sp-card", ".tabs", ".tab", ".input", ".chart", ".acts", ".in"].map((one) => `${one}{background:#eee;border:1px solid #999}`).join("\n");
  writeFileSync(path.join(root, "index.html"), `<!doctype html><html><head><style>${css}</style></head><body></body></html>`);
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "shots", "home"), { recursive: true });
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl: "http://127.0.0.1:1" }));
  const at = (y, w, h) => ({ x: 16, y, w, h });
  const record = (root, boxes, extra = {}) => ({ file: "index.html", root, paints: true, boxes, ...extra });
  const shot = (id) => ({
    screenId: id,
    url: "/",
    file: `${id}.webp`,
    w: 390,
    h: 844,
    drew: {
      /* Keys of a keypad: a single character each, taller than a button. */
      ".key": record("button", [at(500, 110, 90), at(600, 110, 90)], { roles: ["button"], v: [{ c: ["1"], n: 1, b: at(500, 110, 90) }, { p: { op: true, tall: true }, c: ["+"], n: 1, b: at(600, 110, 90) }] }),
      /* A group of buttons with its own label. */
      ".seg": record("div[role=group]", [at(40, 300, 36), at(90, 300, 36)], { roles: ["div[role=group]", "button"], label: "Currency", v: [{ c: ["Week Month"], n: 1, b: at(40, 300, 36) }, { p: { cur: true }, c: ["$ USD"], n: 1, b: at(90, 300, 36) }] }),
      ".sp-x": record("button", [at(140, 32, 32)], { roles: ["button"], label: "Close" }),
      ".tm-row": record("div", [at(180, 340, 40), at(230, 340, 40)], { v: [{ c: ["Once a month$55"], n: 1, b: at(180, 340, 40) }, { p: { over: true }, c: ["Over$9"], n: 1, b: at(230, 340, 40) }] }),
      ".dot": record("i", [at(280, 8, 8)]),
      ".sp-card": record("section[role=dialog]", [at(300, 390, 400)], { roles: ["section[role=dialog]", "button"], label: "Add spending" }),
      ".tabs": record("div[role=tablist]", [at(780, 390, 50)], { roles: ["div[role=tablist]", "button[role=tab]"] }),
      ".tab": record("button[role=tab]", [at(780, 100, 50)], { roles: ["button[role=tab]"] }),
      ".input": record("input", [at(720, 340, 44)], { roles: ["input"] }),
      ".chart": record("section", [at(300, 340, 60)]),
      ".acts": record("div", [at(250, 340, 44)], { roles: ["button"] }),
      ".in": record("span", [at(320, 30, 16), at(340, 30, 16)], { v: [{ p: { "k-good": true }, c: ["Jul"], n: 1, b: at(320, 30, 16) }, { p: { "k-bad": true }, c: ["Aug"], n: 1, b: at(340, 30, 16) }] }),
    },
  });
  writeFileSync(path.join(canvasDir, "shots", "home", "manifest.json"), JSON.stringify({ shots: [shot("home"), shot("home-more")] }));
  const run = await runTool([path.join(TOOL, "system-generate.mjs"), "--scope", "all"], root, 60_000);
  assert.equal(run.code, 0, run.text);
  const plan = JSON.parse(readFileSync(path.join(canvasDir, "generated", "system-plan.json"), "utf8"));
  const byId = Object.fromEntries(plan.sets.map((one) => [one.id, one]));
  const sheet = (id) => [byId[id]?.name, byId[id]?.group, byId[id]?.variants.map((one) => one.label).sort()];
  assert.deepEqual(sheet("key"), ["Keypad key", "Buttons", ["Default", "Operator, tall"]]);
  assert.deepEqual(sheet("seg"), ["Segmented control", "Toggles and tabs", ["Currency", "Default"]], "cur spelled as its screens spell it");
  assert.deepEqual(sheet("sp-x").slice(0, 2), ["Close button", "Buttons"]);
  assert.deepEqual(sheet("tm-row"), ["Row", "Lists and rows", ["Default", "Over"]]);
  assert.deepEqual(sheet("dot").slice(0, 2), ["Dot", "Indicators"]);
  assert.deepEqual(sheet("sp-card").slice(0, 2), ["Add spending", "Dialogs and sheets"], "a dialog by its own title");
  assert.deepEqual(sheet("tabs").slice(0, 2), ["Tab bar", "Toggles and tabs"]);
  assert.deepEqual(sheet("tab").slice(0, 2), ["Tab", "Toggles and tabs"]);
  assert.deepEqual(sheet("input").slice(0, 2), ["Text field", "Fields"]);
  assert.deepEqual(sheet("chart").slice(0, 2), ["Chart", "Cards"]);
  assert.deepEqual(sheet("acts").slice(0, 2), ["Actions bar", "Bars"]);
  assert.deepEqual(sheet("in"), ["Badge", "Badges", ["Bad", "Good"]]);
  assert.deepEqual(plan.sets.filter((one) => one.group === "Other").map((one) => one.name), [], "nothing left in Other here");
  for (const one of plan.sets) assert.doesNotMatch(one.name, /^\.|\b(?:sp|tm|ed|kp)\b/, `${one.name}: plain words`);
});

/* ------------------------------------------------------------------ a plain part's chip is its class */

test("a plain app's part carries its class from the plan to its chip; a component's chip is its file, as before", async () => {
  const { systemChipName } = await coreModule("system");
  /* A component's chip: its file, folder and file for an index file, a library's package and name. */
  assert.equal(systemChipName({ name: "Button", source: "components/ui/button.tsx" }), "button.tsx");
  assert.equal(systemChipName({ name: "Card", source: "components/card/index.tsx" }), "card/index.tsx");
  assert.equal(systemChipName({ name: "Dialog Content", source: "node_modules/@radix-ui/react-dialog/dist/index.js" }), "react-dialog/DialogContent");
  assert.equal(systemChipName({ name: "Toast", source: "node_modules/sonner/dist/index.js" }), "sonner/Toast");
  /* A plain app's part: its class, not the one page every part lives in. */
  assert.equal(systemChipName({ name: "Keypad key", source: "src/pocket.html", part: ".key" }), ".key");
  const { systemPlan } = await import(pathToFileURL(path.join(TOOL, "system-generate.mjs")).href);
  const set = (part) => ({ id: "a", name: "A", group: "Buttons", source: "src/app.html", part, columns: ["default"], variants: [] });
  assert.equal(systemPlan([set(".key")], { specimen: "cuts" }).sets[0].part, ".key");
  assert.equal(Object.hasOwn(systemPlan([set("Card")], { specimen: "cuts" }).sets[0], "part"), false, "a component cut from its screens (Svelte) keeps its file's chip");
  assert.equal(Object.hasOwn(systemPlan([set("Button")]).sets[0], "part"), false, "a Next plan is as it was");
});
