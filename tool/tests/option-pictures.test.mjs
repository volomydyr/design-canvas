/**
 * The agent's pictures on a question and its options, end to end on the lab canvas (lab-canvas.mjs) served by the canvas's own
 * server, in a real browser:
 *   - `drain.mjs --ask-picture` and `--option-picture <n>:<file>` refuse a stray option number and a file that is not a picture,
 *     with the reason and nothing left waiting, and otherwise ask with the pictures stored beside the comment;
 *   - in the box, the question's pictures sit under its words as a saved comment's do; an option's sit at its row's end, two
 *     thumbnails then "+N"; a thumbnail opens the big view under the option's words without picking it, the chip opens the third,
 *     a press on the row picks it, and the keyboard reaches the thumbnails after the row's radio; an option with no picture is
 *     the plain row of before;
 *   - the pick is sent and recorded; the team page built from the canvas holds none of the pictures.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/option-pictures.test.mjs
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";

import { browserSkip, withPort } from "./browser-port.mjs";
import { buildLabCanvas } from "./lab-canvas.mjs";
import { stopCanvasServer, toolArgs } from "./skill-tools.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
const { settle } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "render.mjs")).href);

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return (bytes) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = table[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
})();
const chunk = (type, data) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(CRC(body));
  return Buffer.concat([length, body, crc]);
};
/** A real PNG, `w` by `h`, in two bands. */
function makePng(w, h, top, bottom = [240, 242, 242]) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header[8] = 8;
  header[9] = 2;
  const rows = [];
  for (let y = 0; y < h; y += 1) {
    const row = Buffer.alloc(1 + w * 3);
    for (let x = 0; x < w; x += 1) row.set(y < h * 0.3 ? top : bottom, 1 + x * 3);
    rows.push(row);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

const OPTIONS = ["A bar across the top", "A floating card", "Nothing at the top"];
const review = (out) => JSON.parse(readFileSync(path.join(out, "design-canvas", "comments", "sample.json"), "utf8"));
const folder = (out) => path.join(out, "design-canvas", "comments", "sample");
const staged = (out) => (existsSync(path.join(folder(out), ".pending")) ? readdirSync(path.join(folder(out), ".pending")) : []);

/** drain.mjs from the skill, against the lab's own server. */
const drain = (out, base, args) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(SKILL, "tool", "drain.mjs"), "--canvas", "sample", ...args, "--canvas-url", base, "--project", out], {
      cwd: out,
      env: { ...process.env, CANVAS_ANSWERS_FILE: path.join(out, "machine", "answers.json") },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (data) => (stdout += data));
    child.stderr.on("data", (data) => (stderr += data));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });

/** A handed-off note on the lab's Home screen, written in the page; its id. */
async function handedOffNote(page, base, out) {
  await page.locator("[data-canvas-toolbar] button", { hasText: "Comment" }).click();
  const box = await page.locator('[data-canvas-screen="home"]').first().boundingBox();
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.12);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.22, { steps: 6 });
  await page.mouse.up();
  await page.waitForSelector("[data-canvas-draft-box] textarea");
  await page.locator("[data-canvas-draft-box] textarea").fill("The header feels heavy");
  await page.locator("[data-canvas-draft-box]").getByRole("button", { name: /^Save/ }).click();
  await page.waitForSelector("[data-canvas-draft-box]", { state: "detached" });
  const id = review(out).comments.at(-1).id;
  await fetch(`${base}/api/design-canvas/comments?canvas=sample`, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ handoff: "copy" }) });
  return id;
}

/** The files the agent shows: the question's reference, one sketch for the first option, three for the second. */
function pictureFiles(dir) {
  const write = (name, bytes) => {
    const file = path.join(dir, name);
    writeFileSync(file, bytes);
    return file;
  };
  return {
    ask: write("ask.txt", "Which way should the header go?"),
    options: write("options.txt", OPTIONS.join("\n")),
    reference: write("reference.png", makePng(320, 200, [90, 110, 210])),
    bar: write("bar.png", makePng(320, 200, [32, 169, 185])),
    cards: [1, 2, 3].map((n) => write(`card-${n}.png`, makePng(320, 200, [[200, 80, 120], [235, 160, 60], [120, 170, 90]][n - 1]))),
    words: write("notes.txt", "words, not a picture"),
  };
}

test("pictures on a question and its options: the flags, the box, the big view, picking, the keyboard, and none on the team page", { skip: browserSkip, timeout: 600_000 }, async () => {
  const out = mkdtempSync(path.join(tmpdir(), "canvas-option-pictures-"));
  const files = mkdtempSync(path.join(tmpdir(), "canvas-option-files-"));
  const before = process.env.CANVAS_ANSWERS_FILE;
  try {
    await buildLabCanvas({ out, reviewing: false });
    process.env.CANVAS_ANSWERS_FILE = path.join(out, "machine", "answers.json");
    await withPort(async (port) => {
      const { canvasApp, listen } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
      const app = await canvasApp({ projectRoot: out, recapture: () => null });
      const close = await listen(app.handle, port);
      const base = `http://127.0.0.1:${port}`;
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await page.goto(`${base}/design-canvas/sample`);
        await page.waitForSelector("[data-canvas-toolbar]");
        await settle(page);
        const id = await handedOffNote(page, base, out);
        const f = pictureFiles(files);
        const ask = ["--ids", id, "--ask-file", f.ask, "--options-file", f.options, "--kind", "waits", "--blocks", "Which way the header goes"];

        /* Refused with the reason, nothing left waiting. */
        const stray = await drain(out, base, [...ask, "--option-picture", `4:${f.bar}`]);
        assert.equal(stray.code, 1, stray.stdout);
        assert.match(stray.stderr, /--option-picture 4:.*: there is no option 4; the options file holds 3 \(1 to 3\)/);
        const typo = await drain(out, base, [...ask, "--option-picture", f.bar]);
        assert.match(typo.stderr, /--option-picture takes <option number>:<file>, such as 2:sketch\.png/);
        const words = await drain(out, base, [...ask, "--ask-picture", f.words]);
        assert.match(words.stderr, /--ask-picture: .*notes\.txt is not a picture: a PNG, JPEG, WebP or GIF/);
        assert.deepEqual(staged(out), []);
        assert.equal(review(out).comments.find((one) => one.id === id).question, undefined, "nothing was asked");

        /* Asked with the pictures. */
        const asked = await drain(out, base, [...ask, "--ask-picture", f.reference, "--option-picture", `1:${f.bar}`, ...f.cards.flatMap((card) => ["--option-picture", `2:${card}`])]);
        assert.equal(asked.code, 0, asked.stderr);
        const question = review(out).comments.find((one) => one.id === id).question;
        assert.deepEqual(question.pictures.map((one) => one.name), ["reference.png"]);
        assert.deepEqual(question.optionPictures.map((list) => list.length), [1, 3, 0]);
        assert.deepEqual(staged(out), []);

        /* The box. */
        await page.reload();
        await page.waitForSelector("[data-canvas-toolbar]");
        await settle(page);
        await page.evaluate((one) => window.__devCanvas.openPin(one), id);
        const pin = `[data-canvas-pin-open="${id}"]`;
        await page.waitForSelector(`${pin} [data-canvas-question] [data-canvas-pictures] img`);
        assert.equal(await page.locator(`${pin} [data-canvas-question] [data-canvas-picture]`).count(), 1);
        const row = (n) => `${pin} [data-canvas-option-row="${n}"]`;
        assert.equal(await page.locator(`${row(1)} [data-canvas-option-picture-open]`).count(), 1);
        assert.equal(await page.locator(`${row(2)} [data-canvas-option-picture-open]`).count(), 2);
        assert.equal(await page.locator(`${row(2)} [data-canvas-option-picture-more]`).textContent(), "+1");
        const plain = await page.locator(`${pin} [data-canvas-option="3"]`).evaluate((one) => ({ tag: one.tagName, role: one.getAttribute("role"), text: one.textContent, inRow: one.closest("[data-canvas-option-row]") !== null }));
        assert.deepEqual(plain, { tag: "BUTTON", role: "radio", text: OPTIONS[2], inRow: false }, "an option with no picture is the plain row");
        const structure = await page.locator(row(2)).evaluate((group) => ({
          role: group.getAttribute("role"),
          parts: [...group.querySelectorAll("button")].map((one) => one.getAttribute("role") ?? one.getAttribute("aria-label")),
        }));
        assert.deepEqual(structure, { role: "group", parts: ["radio", "Picture 1 of 3", "Picture 2 of 3", "1 more picture"] });
        const height = await page.locator(`${row(1)} [data-canvas-option-picture-open="1"]`).evaluate((one) => one.getBoundingClientRect().height / (one.closest("[data-canvas-pin-open]").getBoundingClientRect().width / one.closest("[data-canvas-pin-open]").offsetWidth));
        assert.ok(Math.abs(height - 40) < 1, `40 px thumbnails, got ${height}`);

        /* A thumbnail opens the big view under the option's words, and picks nothing. */
        const picked = (n) => page.locator(`${pin} [data-canvas-option="${n}"]`).getAttribute("aria-checked");
        await page.locator(`${row(1)} [data-canvas-option-picture-open="1"]`).click();
        await page.waitForSelector("[data-canvas-evidence-large]");
        assert.equal(await page.locator("[data-canvas-evidence-count]").textContent(), `${OPTIONS[0]} · 1 of 1`);
        assert.equal(await page.locator("[data-canvas-lightbox-remove]").count(), 0, "no Remove on the agent's pictures");
        await page.keyboard.press("Escape");
        await page.waitForSelector("[data-canvas-evidence-large]", { state: "detached" });
        assert.equal(await picked(1), "false", "opening a picture does not pick its option");
        await page.locator(`${row(2)} [data-canvas-option-picture-more]`).click();
        await page.waitForSelector("[data-canvas-evidence-large]");
        assert.equal(await page.locator("[data-canvas-evidence-count]").textContent(), `${OPTIONS[1]} · 3 of 3`);
        await page.keyboard.press("ArrowRight");
        assert.equal(await page.locator("[data-canvas-evidence-count]").textContent(), `${OPTIONS[1]} · 1 of 3`, "it steps through that option's pictures");
        await page.keyboard.press("Escape");
        await page.waitForSelector("[data-canvas-evidence-large]", { state: "detached" });
        assert.equal(await picked(2), "false");
        assert.ok(await page.locator(pin).isVisible(), "the box stays open");

        /* A press on the row's words picks it. */
        const onWords = await page.locator(`${row(2)} span`, { hasText: OPTIONS[1] }).last().boundingBox();
        await page.mouse.click(onWords.x + onWords.width / 2, onWords.y + onWords.height / 2);
        assert.equal(await picked(2), "true");

        /* The keyboard: after a row's radio come its thumbnails. */
        await page.locator(`${pin} [data-canvas-option="1"]`).focus();
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-canvas-option-picture-open")), "1");
        assert.ok(await page.evaluate(() => document.activeElement?.closest("[data-canvas-option-row]")?.getAttribute("data-canvas-option-row") === "1"));
        await page.keyboard.press("Enter");
        await page.waitForSelector("[data-canvas-evidence-large]");
        await page.keyboard.press("Escape");
        assert.equal(await picked(2), "true", "the keyboard's open picked nothing either");

        /* Sent: the record holds the pick; the pictures stay with the exchange. */
        await page.locator(`${pin} [data-canvas-reply-send]`).click();
        for (let wait = 0; wait < 60 && !review(out).comments.find((one) => one.id === id).question?.reply; wait += 1) await page.waitForTimeout(250);
        const after = review(out).comments.find((one) => one.id === id).question;
        assert.equal(after.reply.option, 2);
        assert.equal(after.optionPictures[1].length, 3);
        await page.waitForSelector(`${pin} [data-canvas-option-pictures]`);
        assert.ok((await page.locator(`${pin} [data-canvas-option-pictures]`).count()) >= 2, "an answered exchange keeps its thumbnails");
        await page.close();
      } finally {
        await browser.close();
        app.stop?.();
        await close();
      }
    });

    /* The team page: built from the canvas, it carries none of the comment's pictures. */
    spawnSync("git", ["init", "-q"], { cwd: out });
    /* The team page copies each shot by its plain name beside the manifest, as the capture writes it. */
    const manifest = path.join(out, "design-canvas", "shots", "sample", "manifest.json");
    const shots = JSON.parse(readFileSync(manifest, "utf8"));
    for (const shot of shots.shots) shot.file = path.basename(shot.file);
    writeFileSync(manifest, JSON.stringify(shots, null, 2));
    const built = spawnSync(process.execPath, toolArgs("review-build.mjs", out, ["--canvas", "sample", "--as-is"]), { cwd: out, encoding: "utf8", timeout: 240_000 });
    stopCanvasServer(out);
    assert.equal(built.status, 0, `${built.stdout}${built.stderr}`);
    const page = path.join(out, "design-canvas", "review", "sample");
    const everything = readdirSync(page, { recursive: true }).map(String);
    assert.equal(everything.filter((name) => /c\d+-a\d+\./.test(name)).length, 0, "no picture file of a comment");
    assert.doesNotMatch(readFileSync(path.join(page, "index.html"), "utf8"), /c\d+-a\d+\.(png|jpg|webp|gif)|reference\.png|card-\d\.png/);
  } finally {
    if (before === undefined) delete process.env.CANVAS_ANSWERS_FILE;
    else process.env.CANVAS_ANSWERS_FILE = before;
    rmSync(out, { recursive: true, force: true });
    rmSync(files, { recursive: true, force: true });
  }
});
