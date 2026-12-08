/**
 * Questions first, the whole flow, in a real browser on the navigation lab served by the canvas's own server, with a scripted
 * agent that uses the real drain for its questions: a Send; the agent asks three questions that change the result in one batch;
 * the button says it needs the reviewer's answers, a press on it opens them; two are answered in their boxes; asking again about
 * the third is refused and the round does not pass while it waits; it is answered in the chat; the rest is worked (nothing of it
 * shows); the round ends in one batch and the refresh shows all of it at once.
 *
 * With QUESTIONS_PROOF=<folder>, it keeps pictures at 2x of each state and a recording of the whole flow (video/flow.webm).
 *
 * Browser test: DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/questions-flow.test.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip } from "./browser-port.mjs";
import { withNavLab } from "./nav-harness.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const agent = await import(pathToFileURL(path.join(SKILL, "tool", "agent-status.mjs")).href);
const { passRound } = await import(pathToFileURL(path.join(SKILL, "tool", "passed-state.mjs")).href);
const { commentPaths, readCommentFile, writeCommentFile } = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
const PROOF = process.env.QUESTIONS_PROOF ? path.resolve(process.env.QUESTIONS_PROOF) : null;
const SLUG = "sample";
const VIEW = { width: 1440, height: 900 };
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const drain = (labOut, base, args) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(SKILL, "tool", "drain.mjs"), "--canvas", SLUG, "--canvas-url", base, "--project", labOut, ...args], { cwd: labOut, env: process.env });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });

async function until(what, check, { timeout = 20_000, every = 250 } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  for (;;) {
    last = await check();
    if (last) return last;
    if (Date.now() > deadline) assert.fail(`${what}: ${JSON.stringify(last)}`);
    await sleep(every);
  }
}
async function picture(page, name, selectors, pad = 24) {
  if (!PROOF) return;
  const boxes = (await Promise.all(selectors.map((one) => page.locator(one).first().boundingBox().catch(() => null)))).filter(Boolean);
  if (boxes.length === 0) return;
  const x = Math.max(0, Math.min(...boxes.map((b) => b.x)) - pad);
  const y = Math.max(0, Math.min(...boxes.map((b) => b.y)) - pad);
  const right = Math.min(VIEW.width, Math.max(...boxes.map((b) => b.x + b.width)) + pad);
  const bottom = Math.min(VIEW.height, Math.max(...boxes.map((b) => b.y + b.height)) + pad);
  mkdirSync(path.join(PROOF, "pictures"), { recursive: true });
  await page.screenshot({ path: path.join(PROOF, "pictures", `${name}.png`), clip: { x, y, width: right - x, height: bottom - y } });
}
const button = (page) =>
  page.evaluate(() => {
    const main = document.querySelector("[data-canvas-handoff-send]");
    return main ? { state: main.getAttribute("data-canvas-handoff-send"), words: main.textContent.trim(), sign: Boolean(document.querySelector("[data-canvas-work-ring]")) } : null;
  });
/* The welcome picture's version (its hash), whatever size the zoom asks for. */
const welcome = (page) =>
  page.evaluate(() => {
    const src = document.querySelector('[data-canvas-screen="welcome"] img[data-canvas-shot]')?.getAttribute("src");
    return src ? new URL(src, location.href).searchParams.get("v") : null;
  });

test("questions first: one batch asked, two answered in their boxes, the third held until answered in the chat, the round ends in one batch", { skip: browserSkip, timeout: 400_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    await fresh(async ({ base, labOut }) => {
      const canvasDir = path.join(labOut, "design-canvas");
      const rounds = path.join(canvasDir, "rounds", SLUG);
      mkdirSync(rounds, { recursive: true });
      /* The lab's open notes were never sent: Send carries them (one a hand-off already carried is the agent's, and Send says Sent). */
      {
        const paths = commentPaths(canvasDir, SLUG);
        const file = await readCommentFile(paths);
        await writeCommentFile(paths, { ...file, comments: file.comments.map((one) => (one.consumedAt ? one : { ...one, handedOffAt: null })) }, "the lab's comments", { removes: { reviewer: true } });
      }
      const listening = path.join(rounds, `listening-${process.pid}.json`);
      writeFileSync(listening, `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`);
      const beat = setInterval(() => {
        try {
          const now = new Date();
          utimesSync(listening, now, now);
        } catch {}
      }, 1000);
      const context = await browser.newContext({
        viewport: VIEW,
        deviceScaleFactor: PROOF ? 2 : 1,
        ...(PROOF ? { recordVideo: { dir: path.join(PROOF, "video", "raw"), size: VIEW } } : {}),
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error?.message ?? error)));
      try {
        await page.goto(`${base}/design-canvas/${SLUG}`);
        await page.waitForSelector("[data-canvas-toolbar]");
        await page.waitForFunction(() => window.__devCanvas && document.querySelector("[data-canvas-screen] img[data-canvas-shot]"));
        await sleep(900);
        const before = await welcome(page);

        /* Send, and the agent takes it. */
        await page.locator("[data-canvas-handoff-send]").click();
        await until("sent", async () => (await button(page))?.state === "sent");
        clearInterval(beat);
        rmSync(listening, { force: true });
        renameSync(path.join(rounds, "handoff.json"), path.join(rounds, "handoff-taken.json"));
        agent.startWork(canvasDir, SLUG, { fresh: true, session: null });
        await until("working", async () => ["working", "working-send"].includes((await button(page))?.state));

        /* Three questions in one batch, through the real drain. */
        const batch = path.join(labOut, "batch.json");
        writeFileSync(
          batch,
          JSON.stringify([
            { id: "c1", question: "Should the welcome title stay on one line?", kind: "waits", blocks: "How the welcome title wraps" },
            { id: "c5", question: "Which order should the list use?", options: ["Newest first", "Oldest first"], kind: "waits", blocks: "The list's order" },
            { id: "c21", question: "Keep the filter on the phone list?", kind: "waits", blocks: "Whether the phone list keeps its filter" },
          ]),
        );
        const asked = await drain(labOut, base, ["--ask-batch", batch]);
        assert.equal(asked.code, 0, asked.out);
        const needs = await until("Needs Your Answers", async () => {
          const now = await button(page);
          return now?.words === "Needs Your Answers" ? now : false;
        });
        assert.equal(needs.sign, false, "no ring while the agent waits for answers");
        /* The message shows by itself when the questions arrive. */
        await sleep(500);
        const hint = (await page.locator("[data-canvas-cut-hint]").first().textContent()).trim();
        assert.equal(hint, "3 questions waiting for your answer");
        await picture(page, "1-needs-your-answers", ["[data-canvas-handoff]", "[data-canvas-cut-hint]"]);
        /* A new comment written meanwhile: the button still says Needs Your Answers; the menu sends it. */
        await page.locator('[data-canvas-actions] button[aria-keyshortcuts="C"]').click();
        const frame = await page.evaluate(() => {
          for (const one of document.querySelectorAll("[data-canvas-screen]")) {
            const r = one.getBoundingClientRect();
            if (r.width > 160 && r.height > 120 && r.left > 20 && r.top > 120 && r.right < innerWidth - 20 && r.bottom < innerHeight - 120) return { x: r.left, y: r.top, w: r.width, h: r.height };
          }
          return null;
        });
        assert.ok(frame, "a frame to write on");
        await page.mouse.move(frame.x + frame.w * 0.3, frame.y + frame.h * 0.3);
        await page.mouse.down();
        await page.mouse.move(frame.x + frame.w * 0.5, frame.y + frame.h * 0.4, { steps: 6 });
        await page.mouse.up();
        await page.locator("[data-canvas-draft-box] textarea").first().fill("Make the title bigger");
        await page.locator("[data-canvas-draft-box]").getByRole("button", { name: "Save", exact: true }).first().click();
        await sleep(800);
        /* Out of comment mode and out of the saved comment's box, by Escape, one layer per press (the box first, then the mode, or
           the mode first where the focus is outside the box), checked by state rather than by counting presses. */
        const commentMode = page.locator('[data-canvas-actions] button[aria-keyshortcuts="C"]');
        for (let press = 0; press < 3; press += 1) {
          const open = (await commentMode.getAttribute("aria-pressed")) === "true" || (await page.locator("[data-canvas-pin-open]").count()) > 0;
          if (!open) break;
          await page.keyboard.press("Escape");
          await sleep(300);
        }
        assert.equal(await commentMode.getAttribute("aria-pressed"), "false", "comment mode is off");
        await sleep(500);
        assert.equal((await button(page)).words, "Needs Your Answers", "new comments wait, and the button still asks for the answers");
        await page.locator('[aria-label="More send options"]').click();
        await page.waitForSelector("[data-canvas-send-new]");
        assert.equal((await page.locator("[data-canvas-send-new]").textContent()).trim(), "Send 1 New Comment", "the menu sends the new comments");
        assert.equal((await page.locator("[data-canvas-send-summary]").textContent()).trim(), "1 comment to send");
        await sleep(400);
        await picture(page, "2-menu-send-new", ["[data-canvas-handoff]", "[data-canvas-send-menu]"]);
        await page.keyboard.press("Escape");
        await sleep(400);

        /* A press on Needs Your Answers opens the first question; two are answered in their boxes. */
        const answer = async (id, words) => {
          await page.waitForSelector(`[data-canvas-question="${id}"]`, { timeout: 10_000 });
          await page.locator(`[data-canvas-reply-field="${id}"]`).fill(words);
          /* The box settles its height while it lays out the field; the press goes to its Send directly. */
          await page.evaluate(() => document.querySelector("[data-canvas-reply-send]").click());
          await page.keyboard.press("Escape");
          await sleep(600);
        };
        await page.locator("[data-canvas-handoff-send]").click();
        await page.waitForSelector('[data-canvas-question="c1"]', { timeout: 10_000 });
        await sleep(500);
        await picture(page, "3-question-box", ['[data-canvas-question="c1"]'], 80);
        await answer("c1", "Yes, keep it on one line");
        /* The button again: the next question still open. */
        await page.locator("[data-canvas-handoff-send]").click();
        await answer("c5", "Newest first");
        const two = await until("one left", async () => (await drain(labOut, base, ["--questions"])).out.includes("open c21") || false);
        assert.ok(two);

        /* The third changes the result: asking again does not let the round go on, and nothing passes while it waits. */
        const again = await drain(labOut, base, ["--ask-again"]);
        assert.equal(again.code, 1, again.out);
        assert.match(again.out, /c21 changes the result: asking again does not let the round go on/);
        const heldPass = await passRound({ canvasDir, slugs: [SLUG], covers: false });
        assert.ok(heldPass.some((line) => /keeps the last passed round of sample: held/.test(line)), JSON.stringify(heldPass));
        /* The page reads the agent's state every few seconds: the count follows the answers. */
        let seen = "";
        await until("the count follows", async () => {
          await page.mouse.move(700, 450);
          await sleep(150);
          await page.locator("[data-canvas-handoff-send]").hover();
          await sleep(300);
          const text = ((await page.locator("[data-canvas-cut-hint]").first().textContent().catch(() => "")) ?? "").trim();
          seen = text;
          return text === "1 question waiting for your answer";
        }).catch((error) => assert.fail(`${error.message}; the message said ${JSON.stringify(seen)}`));
        /* The line opens the last one on the phone: crossed to it, not skipped. */
        await page.locator("[data-canvas-handoff-send]").click();
        await page.waitForSelector('[data-canvas-question="c21"]', { timeout: 15_000 });
        const shownDevice = await page.evaluate(() => [...document.querySelectorAll('[aria-pressed="true"][title$=" screens"]')].map((one) => one.getAttribute("title")));
        assert.ok(shownDevice.some((title) => /phone/i.test(title)), `the phone is shown: ${JSON.stringify(shownDevice)}`);
        await sleep(400);
        await picture(page, "4-waiting-question", ['[data-canvas-question="c21"]'], 80);
        await page.keyboard.press("Escape");
        assert.equal((await button(page)).words, "Needs Your Answers");
        /* Answered in the chat: recorded in its box, it leaves the canvas's questions and the round may go on. */
        const fromChat = await drain(labOut, base, ["--ids", "c21", "--from-chat", "Yes, keep the filter on the phone list"]);
        assert.equal(fromChat.code, 0, fromChat.out);
        await until("no answer needed", async () => (await button(page))?.words !== "Needs Your Answers");

        /* It goes on: the rest of the batch is worked; nothing of it shows before the round ends. */
        const manifestFile = path.join(canvasDir, "shots", SLUG, "manifest.json");
        const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
        const source = manifest.shots.find((one) => one.screenId === "item-detail");
        const target = manifest.shots.find((one) => one.screenId === "welcome");
        copyFileSync(path.join(canvasDir, "shots", SLUG, "item-detail.webp"), path.join(canvasDir, "shots", SLUG, "welcome.webp"));
        Object.assign(target, { w: source.w, h: source.h, hash: `agent-welcome-${Date.now()}` });
        delete target.small;
        writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
        const paths = commentPaths(canvasDir, SLUG);
        const file = await readCommentFile(paths);
        for (const id of ["c1", "c5"]) Object.assign(file.comments.find((one) => one.id === id), { consumedAt: new Date().toISOString(), shownOn: [file.comments.find((one) => one.id === id).screenId] });
        await writeCommentFile(paths, file);
        await page.evaluate(() => window.__devCanvas.setDevice("desktop"));
        await until("the desktop's welcome", async () => (await welcome(page)) !== null);
        await sleep(6000);
        assert.equal(await welcome(page), before, "nothing of the batch shows before the round ends");

        /* The round ends in one batch: it passes, as its round tool records it (passed-state.mjs), and the work ends. */
        const passed = await passRound({ canvasDir, slugs: [SLUG] });
        agent.finishWork(canvasDir, SLUG);
        await page.waitForSelector("[data-canvas-finished]", { timeout: 20_000 }).catch(async (error) => {
          const holding = await page.evaluate(() => ({
            open: [...document.querySelectorAll('[aria-expanded="true"], [data-canvas-hold][aria-pressed="true"], [data-canvas-draft-box], [data-canvas-undo], [data-canvas-pin-open], [data-canvas-cut-hint]')].map((one) => one.outerHTML.slice(0, 160)),
            commenting: document.querySelector('[data-canvas-actions] button[aria-keyshortcuts="C"]')?.getAttribute("aria-pressed") ?? null,
            active: document.activeElement?.outerHTML.slice(0, 160),
          }));
          throw new Error(`${error.message}; what holds the popup: ${JSON.stringify(holding)}; the pass said: ${JSON.stringify(passed)}`);
        });
        const loaded = page.waitForEvent("load", { timeout: 20_000 });
        await loaded;
        await page.waitForSelector("[data-canvas-refreshing]", { state: "detached", timeout: 20_000 });
        await page.waitForFunction(() => window.__devCanvas && document.querySelector("[data-canvas-screen] img[data-canvas-shot]"));
        await sleep(900);
        await page.evaluate(() => window.__devCanvas.setDevice("desktop"));
        await until("the desktop's welcome", async () => (await welcome(page)) !== null);
        assert.notEqual(await welcome(page), before, "the whole batch shows at once");
        assert.deepEqual(errors, []);
      } finally {
        clearInterval(beat);
        const video = PROOF ? page.video() : null;
        await context.close();
        if (video) {
          const from = await video.path();
          mkdirSync(path.join(PROOF, "video"), { recursive: true });
          copyFileSync(from, path.join(PROOF, "video", "flow.webm"));
          rmSync(path.dirname(from), { recursive: true, force: true });
        }
      }
    });
  });
});
