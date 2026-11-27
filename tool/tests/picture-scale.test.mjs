/**
 * The picture scale (`pictureScale` in design-canvas/settings.json): a canvas photographed at 2x keeps every size and box in CSS
 * pixels, so everything that reads a picture by those boxes behaves as it does on a 1x canvas. It proves:
 *
 *   - the setting is 1 or 2, and a file without it reads as before (no key in the result)
 *   - a 2x capture writes real device pixels (twice the picture, its small copy a quarter of that) under the same manifest
 *     width, height and measured boxes, and records `scale: 2`; a 1x capture records no scale
 *   - a crop cut from a 2x picture is the 1x crop at twice the pixels, sized in CSS pixels where it is recorded
 *   - the change report marks the same box on a 2x pair as on a 1x pair, and a 1x picture against the same page at 2x is
 *     no change; motion boxes, look-alike groups and layout overlaps read a 2x picture as its 1x self
 *   - the viewer draws the small copy of a 2x frame while it has the pixels for it
 *
 * The browser checks use the skill's own Playwright. The capture runs need a project with Playwright and esbuild:
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/picture-scale.test.mjs
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { chromium } from "playwright";

import { drawsSmall } from "../../core/picture-size.ts";
import * as crops from "../copy-crops.mjs";
import { writeAudit } from "../cleanup.mjs";
import { jobOf } from "../components.mjs";
import { readSettingsSafe } from "../project-settings.mjs";
import { compareRgba, layoutOverlaps, motionBoxes, reportVisualChange, sameLookGroups } from "../visual-delta.mjs";
import { toolArgs } from "./skill-tools.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const made = [];
const scratch = (name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `canvas-picture-scale-${name}-`));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A WebP's or PNG's size in pixels, from its header. */
function pixelSize(bytes) {
  if (bytes.subarray(1, 4).toString("latin1") === "PNG") return { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) };
  const chunk = bytes.subarray(12, 16).toString("latin1");
  if (chunk === "VP8 ") return { w: bytes.readUInt16LE(26) & 0x3fff, h: bytes.readUInt16LE(28) & 0x3fff };
  if (chunk === "VP8L") {
    const bits = bytes.readUInt32LE(21);
    return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") return { w: bytes.readUIntLE(24, 3) + 1, h: bytes.readUIntLE(27, 3) + 1 };
  throw new Error(`not a picture this test reads (${chunk})`);
}

/* ------------------------------------------------------------------ the setting */

test("pictureScale is 1 or 2, and a settings file without it reads as before", () => {
  const read = (raw) => {
    const dir = scratch("settings");
    writeFileSync(path.join(dir, "settings.json"), JSON.stringify(raw));
    return readSettingsSafe(dir);
  };
  assert.equal(read({ appUrl: "http://localhost:3000", pictureScale: 2 }).settings?.pictureScale, 2);
  assert.equal(read({ appUrl: "http://localhost:3000", pictureScale: 1 }).settings?.pictureScale, 1);
  const plain = read({ appUrl: "http://localhost:3000" });
  assert.equal(plain.error, null);
  assert.ok(!("pictureScale" in plain.settings), "a file that does not name it has no such key");
  for (const wrong of [3, 1.5, 0, "2", null])
    assert.match(read({ appUrl: "http://localhost:3000", pictureScale: wrong }).error ?? "", /"pictureScale" is 1 or 2/, `${JSON.stringify(wrong)} is refused`);
});

/* ------------------------------------------------------------------ the viewer's small copy */

test("a 2x frame draws its small copy while the copy has the pixels for it", () => {
  /* A 320px frame at 2x: the manifest says 80 across for the small copy, its file holds 160. */
  const small = { w: 80 };
  assert.equal(drawsSmall(small, 320, 0.25, 1), true, "a 1x frame at a quarter: 80 pixels on screen, 80 in the copy");
  assert.equal(drawsSmall(small, 320, 0.5, 1), false, "a 1x frame at a half needs the full picture");
  assert.equal(drawsSmall(small, 320, 0.5, 1, 2), true, "a 2x frame at a half: 160 on screen, 160 in its copy");
  assert.equal(drawsSmall(small, 320, 0.5, 2, 2), false, "a sharper screen needs the full picture sooner");
  assert.equal(drawsSmall(small, 320, 0.25, 2, 2), true);
  assert.equal(drawsSmall(small, 320, 0.5, 1, 1), drawsSmall(small, 320, 0.5, 1), "scale 1 is the default");
});

/* ------------------------------------------------------------------ pictures made here, at 1x and 2x */

let browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => browser?.close());

/** A page of solid boxes, no text, so a 2x picture brought down to 1x is the 1x picture exactly. */
const boxes = (list, { w = 320, h = 240 } = {}) =>
  `<!doctype html><body style="margin:0;background:#fff;width:${w}px;height:${h}px">${list
    .map(([x, y, bw, bh, color]) => `<div style="position:absolute;left:${x}px;top:${y}px;width:${bw}px;height:${bh}px;background:${color}"></div>`)
    .join("")}</body>`;

/**
 * The page at `scale` device pixels per CSS pixel. Lossless (PNG), so a 2x picture brought down to 1x can equal the 1x one pixel for
 * pixel: WebP's color subsampling blurs a box's edge differently at each scale. The readers decode either format.
 */
async function picture(html, scale, { w = 320, h = 240 } = {}) {
  const context = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    const cdp = await context.newCDPSession(page);
    /* The shutter's own session carries the device metrics, as in the capture: a second session does not see Playwright's. */
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: scale, mobile: false });
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
    return Buffer.from(data, "base64");
  } finally {
    await context.close();
  }
}

const BEFORE = boxes([[40, 60, 80, 40, "#dc2626"], [200, 150, 60, 30, "#1d4ed8"]]);
const AFTER = boxes([[40, 60, 80, 40, "#dc2626"], [210, 160, 60, 30, "#1d4ed8"]]);

test("a crop from a 2x picture is the 1x crop at twice the pixels, and the cleanup records it in CSS pixels", async () => {
  const one = await picture(BEFORE, 1);
  const two = await picture(BEFORE, 2);
  assert.deepEqual(pixelSize(two), { w: 640, h: 480 });
  const box = { x: 40, y: 60, w: 80, h: 40 };
  const context = await browser.newContext();
  try {
    const [crop1] = await crops.cropPictures({ context, items: [{ bytes: one, box }] });
    const [crop2] = await crops.cropPictures({ context, items: [{ bytes: two, box, scale: 2 }] });
    const size1 = pixelSize(crop1);
    assert.deepEqual(size1, { w: 96, h: 56 }, "the box with eight pixels of room on every side");
    assert.deepEqual(pixelSize(crop2), { w: size1.w * 2, h: size1.h * 2 }, "the same box and room, at twice the pixels");
    /* Brought down to 1x, the 2x crop is the 1x crop. */
    const page = await context.newPage();
    await page.addScriptTag({ content: `window.compareRgba = ${compareRgba.toString()};` });
    const changed = await page.evaluate(
      async ({ a, b, w, h }) => {
        const load = async (b64) => createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const pixels = (bitmap) => {
          const canvas = new OffscreenCanvas(w, h);
          const draw = canvas.getContext("2d", { willReadFrequently: true });
          draw.drawImage(bitmap, 0, 0, w, h);
          return draw.getImageData(0, 0, w, h).data;
        };
        return window.compareRgba(pixels(await load(a)), pixels(await load(b)), w, h, [], 32).changed;
      },
      { a: crop1.toString("base64"), b: crop2.toString("base64"), ...size1 },
    );
    assert.equal(changed, 0, "the 2x crop brought down to 1x matches the 1x crop");

    /* A Design System cell cut from a 2x screen: its size is the box, its picture twice that. */
    const cut = await page.evaluate(crops.CUT_OUT, { b64: two.toString("base64"), box, scale: 2 });
    assert.deepEqual([cut.w, cut.h], [80, 40]);
    assert.deepEqual(pixelSize(Buffer.from(cut.b64, "base64")), { w: 160, h: 80 });
    const cut1 = await page.evaluate(crops.CUT_OUT, { b64: one.toString("base64"), box });
    assert.deepEqual([cut1.w, cut1.h], [80, 40]);
    assert.deepEqual(pixelSize(Buffer.from(cut1.b64, "base64")), { w: 80, h: 40 });
  } finally {
    await context.close();
  }

  /* The cleanup's crops of a 2x screen are sized as on a 1x one. */
  const look = "rgb(220, 38, 38)|rgb(255, 255, 255)|0px none rgb(0, 0, 0)|6px|14px 600|40px|8px 16px|";
  const audit = async (bytes, scale) => {
    const canvasDir = scratch("cleanup");
    mkdirSync(path.join(canvasDir, "shots", "media"), { recursive: true });
    writeFileSync(path.join(canvasDir, "shots", "media", "page.webp"), bytes);
    const shot = { screenId: "page", file: "page.webp", w: 320, h: 240, ...(scale ? { scale } : {}), copies: { button: [{ ...box, by: "MediaPage", look }, { x: 200, y: 150, w: 60, h: 30, by: "MediaPage", look }] } };
    writeFileSync(path.join(canvasDir, "shots", "media", "manifest.json"), JSON.stringify({ shots: [shot] }));
    const index = { components: { "app/media/page.tsx": { exports: ["MediaPage"], importers: 0, imports: [] } } };
    const { items } = await writeAudit({ canvasDir, index, system: { sets: [] }, shared: {}, jobOf, browser });
    const crop = items.flatMap((item) => item.pictures).find((one) => one.src.startsWith("_cleanup/"));
    return { crop, bytes: readFileSync(path.join(canvasDir, "shots", crop.src)) };
  };
  const plain = await audit(one, null);
  const sharp = await audit(two, 2);
  assert.deepEqual([sharp.crop.w, sharp.crop.h], [plain.crop.w, plain.crop.h], "the crop is laid out at its 1x size");
  assert.deepEqual(pixelSize(sharp.bytes), { w: plain.crop.w * 2, h: plain.crop.h * 2 }, "and holds twice the pixels");
});

test("the change report marks the same box on a 2x pair as on a 1x pair, and a 1x picture against its 2x self is no change", async () => {
  const pictures = { one: [await picture(BEFORE, 1), await picture(AFTER, 1)], two: [await picture(BEFORE, 2), await picture(AFTER, 2)] };
  const context = await browser.newContext();
  try {
    const report = async (inputs) => {
      const outDir = scratch("delta");
      return reportVisualChange({ context, inputs: new Map(Object.entries(inputs)), comments: [], outDir, canvasSlug: "scale", log: () => undefined });
    };
    const size = { w: 320, h: 240 };
    const [one] = await report({ f: { before: pictures.one[0], after: pictures.one[1], size } });
    const [two] = await report({ f: { before: pictures.two[0], after: pictures.two[1], size, scale: 2, beforeScale: 2 } });
    assert.equal(one.status, "changed");
    assert.deepEqual(one.bbox, { x: 200, y: 150, w: 70, h: 40 }, "the moved box, before and after");
    assert.equal(two.status, "changed");
    assert.deepEqual(two.bbox, one.bbox, "the 2x pair marks the same box");
    assert.equal(two.focusY, one.focusY);
    assert.equal(two.changedPct, one.changedPct);
    assert.deepEqual([two.before, two.after], [size, size], "sizes are CSS pixels");

    /* A canvas switched to 2x: the old 1x picture against the new 2x one of the same page. */
    const [switched] = await report({ f: { before: pictures.one[0], after: pictures.two[0], size, scale: 2, beforeScale: 1 } });
    assert.equal(switched.status, "identical", JSON.stringify(switched));

    /* Motion boxes of 2x shots are the 1x boxes. */
    const moving1 = await motionBoxes(context, pictures.one);
    const moving2 = await motionBoxes(context, pictures.two, 2);
    assert.ok(moving1.length > 0);
    assert.deepEqual(moving2, moving1, "the 2x shots move in the same cells");

    /* Look-alikes: a 2x picture and a 1x one of the same page are one look. */
    const alike = await sameLookGroups({ context, pictures: [{ id: "flat", bytes: pictures.one[0] }, { id: "sharp", bytes: pictures.two[0], scale: 2 }, { id: "moved", bytes: pictures.one[1] }] });
    assert.deepEqual(alike, [["flat", "sharp"]]);

    /* Layout overlap, cut to an option's box in CSS pixels, is the same at 2x. */
    const optionBox = { x: 20, y: 40, w: 280, h: 180 };
    const [flat] = await layoutOverlaps({ context, pictures: [{ id: "a", bytes: pictures.one[0], box: optionBox }, { id: "b", bytes: pictures.one[1], box: optionBox }] });
    const [sharp] = await layoutOverlaps({ context, pictures: [{ id: "a", bytes: pictures.two[0], box: optionBox, scale: 2 }, { id: "b", bytes: pictures.two[1], box: optionBox, scale: 2 }] });
    assert.ok(Math.abs(sharp.overlap - flat.overlap) < 0.02, `overlap ${sharp.overlap} at 2x, ${flat.overlap} at 1x`);
  } finally {
    await context.close();
  }
});

/* ------------------------------------------------------------------ the capture at 2x */

const needsProject = (name, run) =>
  PROJECT ? test(name, { timeout: 400_000 }, run) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, run);

/** A scratch project holding one canvas, `scale`, declared by `declaration`, its settings naming `base` and `settings`. */
function captureProject(name, { base, declaration, settings = {} }) {
  const dir = scratch(name);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(dir, "node_modules"));
  const canvas = path.join(dir, "design-canvas");
  mkdirSync(path.join(canvas, "project"), { recursive: true });
  writeFileSync(path.join(canvas, "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ scale: declaration }, null, 2)};\n`);
  writeFileSync(path.join(canvas, "settings.json"), JSON.stringify({ appUrl: base, ...settings }));
  const dumped = spawnSync(process.execPath, toolArgs("dump-screens.mjs", dir, ["--canvas", "scale"]), { cwd: dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  assert.equal(dumped.status, 0, `dump-screens failed: ${dumped.stderr}`);
  writeFileSync(path.join(dir, "scale.screens.json"), dumped.stdout);
  return { dir, canvas };
}

/** The real capture of every frame of the project's canvas, as a child process. */
const runCapture = (one, base) =>
  new Promise((resolve) => {
    let out = "";
    const child = spawn(
      process.execPath,
      toolArgs("capture.mjs", one.dir, ["--canvas", "scale", "--url", base, "--no-login-check", "--delta-out", path.join(one.dir, "delta"), "--screens-file", path.join(one.dir, "scale.screens.json"), "--no-warm", "--all"]),
      { cwd: one.dir },
    );
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });

/** A small HTTP app: `routes` maps a path to the HTML it answers. Resolves to `{ base, close }`. */
async function serve(routes) {
  const server = http.createServer((request, response) => {
    const html = routes[new URL(request.url, "http://x").pathname];
    response.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    response.end(html ?? "not found");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

/** The colors of a picture at CSS points `[x, y]`, as `[r, g, b]`, decoded in the browser (`scale`: its device pixels per CSS pixel). */
async function colorsAt(bytes, points, scale = 1) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(
      async ({ b64, points: at, scale: k }) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/webp;base64,${b64}`)).blob());
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const draw = canvas.getContext("2d", { willReadFrequently: true });
        draw.drawImage(bitmap, 0, 0);
        return at.map(([x, y]) => [...draw.getImageData(Math.floor(x * k), Math.floor(y * k), 1, 1).data.slice(0, 3)]);
      },
      { b64: bytes.toString("base64"), points, scale },
    );
  } finally {
    await page.close();
  }
}

needsProject("a 2x capture writes twice the pixels under the same manifest sizes and boxes, and its change report marks the 1x box", async () => {
  const state = { left: 40 };
  const page = () =>
    `<!doctype html><html><head><meta charset="utf-8"><title>Scale</title><style>body{margin:0;background:#fff;font:16px sans-serif}</style></head><body>` +
    `<h1 style="margin:0;padding:8px;font-size:20px">Scale Fixture</h1>` +
    `<div style="position:absolute;left:${state.left}px;top:80px;width:80px;height:40px;background:#dc2626"></div>` +
    `<button style="position:absolute;left:180px;top:80px;width:100px;height:32px">Open Panel</button></body></html>`;
  const server = http.createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(request.url.startsWith("/panel") ? page().replace("Scale Fixture", "Panel Fixture") : page());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const screen = (id, route, expect) => ({ id, label: id, note: "A frame of the scale fixture", route, kind: "Fixture", expect: [expect], oneViewport: true, sparse: true });
    const declaration = {
      title: "Scale",
      note: "The scale fixture.",
      viewport: { w: 320, h: 240 },
      frameScale: 1,
      flows: [{ id: "scale", title: "Scale", note: "Frames of the scale fixture.", screens: [screen("box", "/box", "Scale Fixture"), screen("panel", "/panel", "Panel Fixture")], edges: [{ from: "box", to: "panel", origin: "Open Panel" }] }],
    };
    const project = (scale) => captureProject(`capture-${scale}`, { base, declaration, settings: scale === 2 ? { pictureScale: 2 } : {} });
    const capture = (one) => runCapture(one, base);
    const flat = project(1);
    const sharp = project(2);
    for (const one of [flat, sharp]) {
      const run = await capture(one);
      assert.equal(run.code, 0, run.out);
    }
    const manifest = (one) => JSON.parse(readFileSync(path.join(one.canvas, "shots", "scale", "manifest.json"), "utf8"));
    const file = (one, name) => readFileSync(path.join(one.canvas, "shots", "scale", name));
    const [m1, m2] = [manifest(flat), manifest(sharp)];
    for (const id of ["box", "panel"]) {
      const [s1, s2] = [m1.shots.find((one) => one.screenId === id), m2.shots.find((one) => one.screenId === id)];
      assert.deepEqual([s1.w, s1.h, s2.w, s2.h], [320, 240, 320, 240], `${id}: the manifest keeps CSS sizes`);
      assert.ok(!("scale" in s1), `${id}: a 1x shot records no scale`);
      assert.equal(s2.scale, 2, `${id}: a 2x shot records its scale`);
      assert.deepEqual(pixelSize(file(flat, s1.file)), { w: 320, h: 240 });
      assert.deepEqual(pixelSize(file(sharp, s2.file)), { w: 640, h: 480 }, `${id}: real device pixels`);
      assert.deepEqual(s2.small, s1.small, `${id}: the small copy's recorded size is the same`);
      assert.deepEqual(pixelSize(file(flat, `small/${s1.file}`)), { w: 80, h: 60 });
      assert.deepEqual(pixelSize(file(sharp, `small/${s2.file}`)), { w: 160, h: 120 }, `${id}: the small copy is a quarter of the picture`);
      assert.deepEqual(s2.claims, s1.claims, `${id}: the claims are the same`);
    }
    assert.deepEqual(m2.shots.find((one) => one.screenId === "box").origins, m1.shots.find((one) => one.screenId === "box").origins, "measured boxes are CSS pixels at both scales");

    /* The box moves; each canvas is taken again and its change report marks the same box. */
    state.left = 60;
    for (const one of [flat, sharp]) {
      const run = await capture(one);
      assert.equal(run.code, 0, run.out);
    }
    const delta = (one) => JSON.parse(readFileSync(path.join(one.dir, "delta", "delta.json"), "utf8")).frames.find((frame) => frame.id === "box");
    const [d1, d2] = [delta(flat), delta(sharp)];
    assert.equal(d1.status, "changed");
    assert.deepEqual(d1.bbox, { x: 40, y: 80, w: 100, h: 40 });
    assert.equal(d2.status, "changed");
    assert.deepEqual(d2.bbox, d1.bbox, "the 2x canvas marks the same box");
    assert.deepEqual([d2.before, d2.after], [d1.before, d1.after]);
  } finally {
    server.close();
  }
});

/* ------------------------------------------------------------------ what the window shows */

/** Near a color: each channel within 40 of it (WebP blurs a flat color's edge a little). */
const near = (got, want) => got.every((value, at) => Math.abs(value - want[at]) <= 40);
const BLUE = [29, 78, 216];
const GREEN = [22, 163, 74];

/** One capture of the window fixture, shared by the two tests below: `{ shotOf(id), bytesOf(id) }`. */
let windowRun = null;
function windowCapture() {
  windowRun ??= (async () => {
    const head = `<!doctype html><html><head><meta charset="utf-8"><title>Window</title><style>body{margin:0;background:#fff;font:16px sans-serif}</style></head><body>`;
    const app = await serve({
      /* A control two screens down opens a sheet fixed to the bottom of the window. */
      "/below":
        head +
        `<h1 style="margin:0;padding:8px;font-size:20px">Long Page</h1><div style="height:600px"></div>` +
        `<button onclick="document.getElementById('sheet').style.display='block'" style="width:120px;height:32px">Open Sheet</button><div style="height:600px"></div>` +
        `<div id="sheet" style="display:none;position:fixed;left:0;right:0;bottom:0;height:120px;background:#1d4ed8;color:#fff">Sheet Open</div></body></html>`,
      /* A page that scrolls the whole window, with a bar fixed to the bottom of the window. */
      "/tall-bar":
        head +
        `<div style="height:640px;padding:8px">Top Row</div><p style="margin:0;padding:8px">Last Row</p><div style="height:40px"></div>` +
        `<nav style="position:fixed;left:0;right:0;bottom:0;height:40px;background:#16a34a;color:#fff">Bottom Bar</nav></body></html>`,
    });
    try {
      const screen = (id, route, expect, extra = {}) => ({ id, label: id, note: "A frame of the window fixture", route, kind: "Fixture", expect: [expect], sparse: true, ...extra });
      const declaration = {
        title: "Window",
        note: "The window fixture.",
        viewport: { w: 320, h: 240 },
        frameScale: 1,
        flows: [
          {
            id: "window",
            title: "Window",
            note: "Frames of the window fixture.",
            screens: [
              screen("sheet", "/below", "Sheet Open", { oneViewport: true, steps: [{ click: "Open Sheet" }, { waitText: "Sheet Open" }] }),
              screen("tall-bar", "/tall-bar", "Bottom Bar", { fullPage: true }),
            ],
            edges: [],
          },
        ],
      };
      const one = captureProject("window", { base: app.base, declaration });
      const run = await runCapture(one, app.base);
      assert.equal(run.code, 0, run.out);
      const manifest = JSON.parse(readFileSync(path.join(one.canvas, "shots", "scale", "manifest.json"), "utf8"));
      const shotOf = (id) => manifest.shots.find((shot) => shot.screenId === id);
      return { shotOf, bytesOf: (id) => readFileSync(path.join(one.canvas, "shots", "scale", shotOf(id).file)) };
    } finally {
      app.close();
    }
  })();
  return windowRun;
}

needsProject("a frame whose press scrolled the window is photographed where the window stands", async () => {
  const { shotOf, bytesOf } = await windowCapture();
  /* The sheet is what the window shows after the press: its bottom 120 pixels are the sheet. */
  const sheet = shotOf("sheet");
  assert.deepEqual([sheet.w, sheet.h, sheet.wholePage], [320, 240, false]);
  const [inSheet, nearBottom] = await colorsAt(bytesOf("sheet"), [[160, 180], [300, 235]]);
  assert.ok(near(inSheet, BLUE) && near(nearBottom, BLUE), `the open sheet is in the picture, found ${JSON.stringify([inSheet, nearBottom])}`);
});

needsProject("a full-length picture of a page that scrolls the window draws its bottom bar at the bottom", async () => {
  const { shotOf, bytesOf } = await windowCapture();
  const tall = shotOf("tall-bar");
  assert.equal(tall.wholePage, true, "photographed full length");
  assert.equal(tall.stable, true, "two shots in a row came out the same");
  assert.ok(tall.h > 600, `the picture is the page's length, ${tall.h}`);
  const [bottom, fold] = await colorsAt(bytesOf("tall-bar"), [[160, tall.h - 20], [160, 220]]);
  assert.ok(near(bottom, GREEN), `the bar is at the bottom of the picture, found ${JSON.stringify(bottom)}`);
  assert.ok(!near(fold, GREEN), `no bar where the window's bottom was, found ${JSON.stringify(fold)}`);
});

/* ------------------------------------------------------------------ a browser as a person's */

needsProject("every capture page reads navigator.webdriver as false, as a person's browser does, in its frames too", async () => {
  const says = `document.body.insertAdjacentHTML("beforeend", "<p>" + (navigator.webdriver ? "Automated Browser" : "Real Browser") + "</p>")`;
  const app = await serve({
    /* An app that lets automated browsers past a gate a person meets: the picture must show what a person sees. */
    "/gate": `<!doctype html><html><head><meta charset="utf-8"><title>Gate</title></head><body style="margin:0;font:16px sans-serif"><h1>Gate</h1><iframe title="Inner" src="/inner" width="300" height="80"></iframe><script>${says}</script></body></html>`,
    "/inner": `<!doctype html><body><script>${says}</script></body>`,
  });
  try {
    const declaration = {
      title: "Gate",
      note: "The gate fixture.",
      viewport: { w: 320, h: 240 },
      frameScale: 1,
      flows: [{ id: "gate", title: "Gate", note: "Frames of the gate fixture.", screens: [{ id: "gate", label: "gate", note: "A gate that reads the automation flag", route: "/gate", kind: "Fixture", expect: ["Real Browser"], expectMissing: ["Automated Browser"], oneViewport: true, sparse: true }], edges: [] }],
    };
    const one = captureProject("gate", { base: app.base, declaration });
    const run = await runCapture(one, app.base);
    const manifest = JSON.parse(readFileSync(path.join(one.canvas, "shots", "scale", "manifest.json"), "utf8"));
    const shot = manifest.shots.find((one) => one.screenId === "gate");
    /* The claims read the inner frame's words too, so "Automated Browser" from either document fails the frame. */
    assert.deepEqual(shot?.claims.filter((claim) => !claim.met), [], `the page saw a person's browser\n${run.out}`);
    assert.equal(run.code, 0, run.out);
  } finally {
    app.close();
  }
});
