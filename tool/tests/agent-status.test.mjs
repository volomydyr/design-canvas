/**
 * The canvas shows what the agent is doing and refreshes itself when a round is finished: the whole flow, in a real browser, on
 * the navigation lab (nav-lab.mjs) served by the canvas's own server, with a scripted agent that writes the state file, the
 * pictures, the marks and the comments on disk the way the tools do (tool/agent-status.mjs, the shot manifest, the signed review
 * file).
 *
 *   flow      Send (a waiter listening) and the agent takes it: the button says Working. Meanwhile the agent recaptures a
 *             screen, marks another and works a note, and none of it shows; the reviewer writes a note, which shows at once and
 *             stays theirs, and sends it: Sent, then Working again. The hover and the menu carry the one line. The
 *             round ends while a comment box is open: nothing shows until it closes; then the popup counts down, the refresh
 *             shows its line for at least two seconds, and the canvas comes back at the same place with the review row at 1 and
 *             the agent's work drawn.
 *   declined  opened while the agent works (the button says Working); the round ends, the popup offers, Not Now: it goes, nothing
 *             stays, nothing of the work shows; a reload by hand shows it and offers nothing.
 *
 * With AGENT_STATUS_PROOF=<folder>, it also keeps pictures at 2x of every state (pictures/) and a recording of each path
 * (video/flow.webm, video/not-now.webm) at real speed.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/agent-status.test.mjs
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
const { commentPaths, readCommentFile, writeCommentFile } = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
const { passRound } = await import(pathToFileURL(path.join(SKILL, "tool", "passed-state.mjs")).href);

/** The lab's open notes, as never sent: Send carries them (one a hand-off already carried is the agent's, and Send says Sent). */
async function neverSent(labOut) {
  const paths = commentPaths(path.join(labOut, "design-canvas"), "sample");
  const file = await readCommentFile(paths);
  await writeCommentFile(paths, { ...file, comments: file.comments.map((one) => (one.consumedAt ? one : { ...one, handedOffAt: null })) }, "the lab's comments", { removes: { reviewer: true } });
}
const PROOF = process.env.AGENT_STATUS_PROOF ? path.resolve(process.env.AGENT_STATUS_PROOF) : null;
const SLUG = "sample";
const VIEW = { width: 1440, height: 900 };
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The agent's side, written on disk as the tools write it. */
function scriptedAgent(labOut) {
  const canvasDir = path.join(labOut, "design-canvas");
  const rounds = path.join(canvasDir, "rounds", SLUG);
  const shots = path.join(canvasDir, "shots", SLUG);
  const review = commentPaths(canvasDir, SLUG);
  const edit = async (change) => {
    const file = await readCommentFile(review);
    change(file);
    await writeCommentFile(review, file);
  };
  return {
    canvasDir,
    /** A waiter's listening record, kept fresh, so a Send is answered as picked up. Returns its stop. */
    listen() {
      mkdirSync(rounds, { recursive: true });
      const file = path.join(rounds, `listening-${process.pid}.json`);
      writeFileSync(file, `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`);
      const timer = setInterval(() => {
        try {
          const now = new Date();
          utimesSync(file, now, now);
        } catch {}
      }, 1000);
      return () => {
        clearInterval(timer);
        rmSync(file, { force: true });
      };
    },
    /** The waiter takes the Send and wakes its session: the work begins. */
    take() {
      try {
        renameSync(path.join(rounds, "handoff.json"), path.join(rounds, "handoff-taken.json"));
      } catch {}
      agent.startWork(canvasDir, SLUG, { fresh: true });
    },
    step: (text, done, total) => agent.reportStep(canvasDir, SLUG, { text, done, total }),
    /** A new picture of `screenId` (another screen's bytes, so it shows), as a capture writes it. */
    recapture(screenId, from) {
      const manifestFile = path.join(shots, "manifest.json");
      const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
      const source = manifest.shots.find((one) => one.screenId === from);
      const target = manifest.shots.find((one) => one.screenId === screenId);
      copyFileSync(path.join(shots, `${from}.webp`), path.join(shots, `${screenId}.webp`));
      Object.assign(target, { w: source.w, h: source.h, hash: `agent-${screenId}-${Date.now()}`, capturedAt: new Date().toISOString() });
      delete target.small;
      writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
    },
    mark: (screenId, kind) => edit((file) => (file.waiting = { ...(file.waiting ?? {}), [screenId]: kind })),
    /** A note worked as `drain.mjs --shown-on` marks it. */
    work: (id) =>
      edit((file) => {
        const one = file.comments.find((comment) => comment.id === id);
        Object.assign(one, { consumedAt: new Date().toISOString(), shownOn: [one.screenId] });
      }),
    /* The work ends as the waiter ends it (wait-handoff.mjs): a finished round is recorded as passed first, so the reviewer's page is served it (passed-state.mjs). */
    finish: async () => {
      const lines = await passRound({ canvasDir, slugs: [SLUG], ifFinished: true, covers: false });
      assert.deepEqual(lines, [], "the round is recorded as passed");
      agent.finishWork(canvasDir, SLUG);
    },
    status: () => agent.statusFor(canvasDir, SLUG),
  };
}

const ready = async (page) => {
  await page.waitForSelector("[data-canvas-toolbar]");
  await page.waitForFunction(() => window.__devCanvas && document.querySelector("[data-canvas-screen] img[data-canvas-shot]"));
  await page.waitForTimeout(900);
};
const dev = (page, fn, ...args) => page.evaluate(([fn, args]) => window.__devCanvas[fn](...args), [fn, args]);
/** Everything the agent's work would change on the page, read at once. */
const drawn = (page) =>
  page.evaluate(() => {
    const src = (id) => document.querySelector(`[data-canvas-screen="${id}"] img[data-canvas-shot]`)?.getAttribute("src") ?? null;
    const tone = (id) => document.querySelector(`[data-canvas-pin="${id}"]`)?.getAttribute("data-canvas-pin-tone") ?? null;
    const label = document.querySelector("[data-canvas-review] [data-canvas-stepper] button[title='Go to this one']");
    return {
      welcome: src("welcome"),
      c1: tone("c1"),
      pins: [...document.querySelectorAll("[data-canvas-pin]")].map((one) => one.getAttribute("data-canvas-pin")),
      row: label?.textContent?.replace(/\s+/g, " ").trim() ?? "",
      review: document.querySelector("[data-canvas-review]")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
    };
  });
const button = (page) =>
  page.evaluate(() => {
    const main = document.querySelector("[data-canvas-handoff-send]");
    const at = (state) => state === "working" || state === "working-send";
    return main
      ? { state: main.getAttribute("data-canvas-handoff-send"), words: main.textContent.trim(), busy: at(main.getAttribute("data-canvas-handoff-send")) }
      : null;
  });
/** Comment mode on or off, by its pill. */
async function commentMode(page, on) {
  const pill = page.locator('[data-canvas-actions] button[aria-keyshortcuts="C"]').first();
  if ((await pill.getAttribute("aria-pressed")) !== String(on)) await pill.click();
  await until(`Comment mode ${on ? "on" : "off"}`, async () => (await pill.getAttribute("aria-pressed")) === String(on));
}
/** A frame wholly in the window and big enough to draw a note on, other than the ones the agent changes. */
const roomyFrame = (page, not) =>
  page.evaluate((not) => {
    for (const one of document.querySelectorAll("[data-canvas-screen]")) {
      const id = one.getAttribute("data-canvas-screen");
      const r = one.getBoundingClientRect();
      if (!not.includes(id) && r.width > 160 && r.height > 120 && r.left > 20 && r.top > 120 && r.right < innerWidth - 20 && r.bottom < innerHeight - 120)
        return { id, x: r.left, y: r.top, width: r.width, height: r.height };
    }
    return null;
  }, not);
/** Waits until `check` holds, polling; fails with `what` and the last value. */
async function until(what, check, { timeout = 20_000, every = 200 } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  for (;;) {
    last = await check();
    if (last && (last === true || last.ok !== false)) return last;
    if (Date.now() > deadline) assert.fail(`${what}: ${JSON.stringify(last)}`);
    await sleep(every);
  }
}

/** A picture of a part of the page at 2x, padded; for the owner's review only. */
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

async function context(browser, video) {
  const options = { viewport: VIEW, deviceScaleFactor: PROOF ? 2 : 1, permissions: ["clipboard-read", "clipboard-write"] };
  if (PROOF && video) options.recordVideo = { dir: path.join(PROOF, "video", `${video}-raw`), size: VIEW };
  return browser.newContext(options);
}
async function keepVideo(page, ctx, name) {
  const video = PROOF ? page.video() : null;
  await ctx.close();
  if (!video) return;
  const from = await video.path();
  mkdirSync(path.join(PROOF, "video"), { recursive: true });
  copyFileSync(from, path.join(PROOF, "video", `${name}.webm`));
  rmSync(path.dirname(from), { recursive: true, force: true });
}
const watchErrors = (page) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error?.message ?? error)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  return errors;
};

test("send, work, a comment meanwhile, the end, the countdown and the refresh", { skip: browserSkip, timeout: 400_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    await fresh(async ({ base, labOut }) => {
      await neverSent(labOut);
      const scripted = scriptedAgent(labOut);
      const stopListening = scripted.listen();
      const ctx = await context(browser, "flow");
      const page = await ctx.newPage();
      const errors = watchErrors(page);
      try {
        await page.goto(`${base}/design-canvas/${SLUG}`);
        await ready(page);
        const before = await drawn(page);
        assert.ok(before.welcome && before.c1, `the lab draws welcome and c1: ${JSON.stringify(before)}`);
        const resting = await button(page);
        assert.equal(resting.state, "rest");
        await picture(page, "1-button-at-rest", ["[data-canvas-handoff]"]);

        /* Send: picked up by the listening waiter, which the agent takes. */
        await page.locator("[data-canvas-handoff-send]").click();
        await until("the send is picked up", async () => (await button(page)).state === "sent");
        scripted.take();
        /* After Sent's moment the button says Working, with the ring: everything waiting is with the agent, so nothing is offered again. */
        const working = await until("Working, with the ring", async () => {
          const now = await button(page);
          return now.state === "working" && now.busy ? now : { ok: false, ...now };
        });
        assert.match(working.words, /^Working/);
        await page.locator("[data-canvas-handoff-send]").hover();
        const sinceLine = await until("the hover line", async () => (await page.locator("[data-canvas-cut-hint]").textContent().catch(() => ""))?.replace(/\u00a0/g, " ") || false);
        assert.match(sinceLine, /^Working since \d{1,2}:\d{2}( ?[AP]M)?$/);
        await picture(page, "2-button-working-hover", ["[data-canvas-handoff]", "[data-canvas-cut-hint]"]);
        await page.mouse.move(700, 450);

        /* The agent works: a step, a new picture, a new mark, a worked note. None of it shows. */
        scripted.step("Capturing screens", 3, 8);
        scripted.recapture("welcome", "item-detail");
        await scripted.mark("item-list", "changed");
        await scripted.work("c1");
        await sleep(9000);
        const during = await drawn(page);
        assert.equal(during.welcome, before.welcome, "the new picture waits");
        assert.equal(during.c1, before.c1, "the worked note does not turn");
        assert.equal(during.review, before.review, "the review row is unchanged");

        /* The reviewer writes a note meanwhile: it shows at once and stays theirs. */
        await commentMode(page, true);
        const frame = await roomyFrame(page, ["welcome"]);
        assert.ok(frame, "a frame to write on is in view");
        await page.mouse.move(frame.x + frame.width * 0.3, frame.y + frame.height * 0.3);
        await page.mouse.down();
        await page.mouse.move(frame.x + frame.width * 0.5, frame.y + frame.height * 0.4, { steps: 6 });
        await page.mouse.up();
        await page.locator("[data-canvas-draft-box] textarea").first().fill("Make the button wider");
        await page.locator("[data-canvas-draft-box]").getByRole("button", { name: "Save", exact: true }).first().click();
        const mine = await until("the reviewer's note shows", async () => {
          const pins = (await drawn(page)).pins.filter((id) => !before.pins.includes(id));
          return pins.length === 1 ? pins[0] : false;
        });
        await page.keyboard.press("Escape");
        await commentMode(page, false);
        await sleep(5000);
        const afterWrite = await drawn(page);
        assert.ok(afterWrite.pins.includes(mine), "after the next read it is still drawn");
        /* The note's save answered with the whole file, the agent's work in it: still none of it shows. */
        assert.equal(afterWrite.welcome, before.welcome, "the new picture still waits after the reviewer's write");
        assert.equal(afterWrite.c1, before.c1, "the worked note still does not turn after the reviewer's write");

        /* Something to send while the agent works: Send to Agent with the count; a press is simply sent, never "no agent". */
        await until("Send to Agent while working", async () => {
          const now = await button(page);
          return now.state === "working-send" && /^Send to Claude\d+$/.test(now.words) ? now : { ok: false, ...now };
        });
        await page.locator("[data-canvas-handoff-send]").hover();
        await sleep(400);
        await picture(page, "3-button-send-while-working-hover", ["[data-canvas-handoff]", "[data-canvas-cut-hint]"]);
        stopListening();
        await page.locator("[data-canvas-handoff-send]").click();
        await until("Sent", async () => /^Sent to Claude\d+$/.test((await button(page)).words));
        await picture(page, "4-button-sent-while-working", ["[data-canvas-handoff]"]);
        assert.equal(await page.locator('[aria-label="More send options"][aria-expanded="true"]').count(), 0, "the menu did not open by itself");
        await until("Working again, the new note with the agent", async () => (await button(page)).state === "working", { timeout: 6000 });
        await page.mouse.move(700, 450);
        await page.locator("[data-canvas-handoff-send]").hover();
        const line = await until("the line with the step", async () => {
          const text = ((await page.locator("[data-canvas-cut-hint]").textContent().catch(() => "")) ?? "").trim();
          return text === "Capturing screens, 3 of 8" ? text : false;
        });
        assert.equal(line, "Capturing screens, 3 of 8", "one message: the step with its count");
        assert.equal(/queued/i.test(await page.locator("body").textContent()), false, "no word queued anywhere");
        /* The menu: the summary of what went and Copy Prompt; nothing unsent, so no Clear Unsent; no line, no Send. */
        await page.locator('[aria-label="More send options"]').click();
        await page.waitForSelector("[data-canvas-send-summary]");
        assert.match((await page.locator("[data-canvas-send-summary]").textContent()).trim(), /^Sent: \d+ comments?/);
        assert.deepEqual((await page.locator("[data-canvas-send-menu] button").allTextContents()).map((one) => one.trim()), ["Copy Prompt"]);
        await sleep(400);
        await picture(page, "5-menu-sent", ["[data-canvas-handoff]", "[data-canvas-send-menu]"]);
        await page.keyboard.press("Escape");
        await page.mouse.move(700, 450);
        assert.equal(await page.locator("[data-canvas-finished]").count(), 0);
        assert.deepEqual((await drawn(page)).welcome, before.welcome);

        /* The round ends while a comment box is open: nothing shows until it closes. */
        await dev(page, "openPin", "c5");
        await sleep(1200);
        const place = await dev(page, "read");
        const view = await dev(page, "view");
        scripted.step("Checking the canvas");
        await scripted.finish();
        await sleep(9000);
        assert.equal(await page.locator("[data-canvas-finished]").count(), 0, "busy: nothing shows");
        assert.equal((await button(page))?.busy ?? false, false, "the work's forms are gone");
        await dev(page, "openPin", null);
        await page.waitForSelector("[data-canvas-finished]", { timeout: 6000 });
        const shownAt = Date.now();
        const popup = (await page.locator("[data-canvas-finished]").textContent()).trim();
        assert.equal(popup, "Claude finishedRefreshing in 3Not Now");
        await sleep(450);
        await picture(page, "6-popup", ["[data-canvas-finished]"], 32);
        await until("it counts to 2", async () => (await page.locator("[data-canvas-finished-count]").textContent().catch(() => "")) === "Refreshing in 2", { timeout: 2500, every: 100 });
        await until("it counts to 1", async () => (await page.locator("[data-canvas-finished-count]").textContent().catch(() => "")) === "Refreshing in 1", { timeout: 2500, every: 100 });
        /* The refresh: its line, across the reload, for at least two seconds. */
        const loaded = page.waitForEvent("load", { timeout: 20_000 });
        await page.waitForSelector("[data-canvas-refreshing]", { timeout: 4000 });
        const coverAt = Date.now();
        assert.ok(coverAt - shownAt >= 2500, `the countdown took ${coverAt - shownAt} ms`);
        assert.equal((await page.locator("[data-canvas-refreshing]").textContent()).trim(), "Loading what Claude changed");
        await picture(page, "7-refresh-line", ["[data-canvas-refreshing] p"], 160);
        await loaded;
        assert.equal(await page.locator("[data-canvas-refreshing]").count(), 1, "the reloaded page goes on with the line");
        await page.waitForSelector("[data-canvas-refreshing]", { state: "detached", timeout: 20_000 });
        const lasted = Date.now() - coverAt;
        assert.ok(lasted >= 2000, `the refresh lasted ${lasted} ms`);
        await ready(page);

        /* The result: the same place, the row at 1, the agent's work drawn, the reviewer's note kept, nothing said. */
        assert.equal(await dev(page, "view"), view);
        const after = await dev(page, "read");
        assert.ok(Math.abs(after.z - place.z) < 1e-6 && Math.abs(after.x - place.x) < 2 && Math.abs(after.y - place.y) < 2, `place ${JSON.stringify(after)} against ${JSON.stringify(place)}`);
        const result = await drawn(page);
        assert.notEqual(result.welcome, before.welcome, "the new picture shows");
        assert.notEqual(result.c1, before.c1, "the worked note shows as worked");
        assert.ok(result.pins.includes(mine), "the reviewer's note is there");
        assert.match(result.row, /^1 of \d+/, `the row starts at 1: ${result.row}`);
        assert.equal(await page.locator("[data-canvas-finished]").count(), 0);
        await sleep(2000);
        assert.deepEqual(errors, []);
      } finally {
        stopListening();
        await keepVideo(page, ctx, "flow");
      }
    });
  });
});

test("opened while the agent works; the round ends; Not Now leaves nothing, and a reload shows the work", { skip: browserSkip, timeout: 300_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    await fresh(async ({ base, labOut }) => {
      await neverSent(labOut);
      const scripted = scriptedAgent(labOut);
      agent.startWork(scripted.canvasDir, SLUG, { fresh: true });
      scripted.step("Exploring the app");
      const ctx = await context(browser, "not-now");
      const page = await ctx.newPage();
      const errors = watchErrors(page);
      try {
        await page.goto(`${base}/design-canvas/${SLUG}`);
        await ready(page);
        const opened = await until("Working at open", async () => {
          const now = await button(page);
          return now?.busy ? now : { ok: false, ...now };
        });
        assert.match(opened.words, /^(Working|Send to Claude\d+)$/);
        const before = await drawn(page);
        scripted.recapture("welcome", "item-detail");
        await scripted.work("c1");
        await sleep(6000);
        assert.deepEqual(await drawn(page), before, "nothing of the agent's shows while it works");
        await scripted.finish();
        await page.waitForSelector("[data-canvas-finished]", { timeout: 15_000 });
        await sleep(600);
        await page.locator("[data-canvas-not-now]").click();
        await page.waitForSelector("[data-canvas-finished]", { state: "detached", timeout: 3000 });
        await sleep(6000);
        assert.equal(await page.locator("[data-canvas-finished], [data-canvas-refreshing], [data-canvas-changed]").count(), 0, "nothing stays");
        assert.deepEqual(await drawn(page), before, "the page stays as it was");
        assert.equal((await button(page))?.busy ?? false, false, "the work's forms are gone");
        /* A reload by hand shows the work, and offers nothing. */
        await page.reload();
        await ready(page);
        const reloaded = await drawn(page);
        assert.notEqual(reloaded.welcome, before.welcome);
        assert.notEqual(reloaded.c1, before.c1);
        await sleep(9000);
        assert.equal(await page.locator("[data-canvas-finished], [data-canvas-refreshing]").count(), 0);
        assert.deepEqual(errors, []);
      } finally {
        await keepVideo(page, ctx, "not-now");
      }
    });
  });
});

/**
 * One message at a time under the button, read from the page: since when with no step, the step with its count, Last update alone
 * once the agent has been quiet over two minutes, and step words too long for one line, which wrap but stay one message. In a wide
 * window and in the narrowest one the canvas draws in.
 */
test("the line: one message at a time, never a stack", { skip: browserSkip, timeout: 300_000 }, async () => {
  const LONG = "Capturing every screen of the checkout and the account pages on the phone";
  const read = async (page) => page.evaluate(() => document.querySelector("[data-canvas-cut-hint] span")?.textContent ?? null);
  /* A fresh lab per window: work there begins ten minutes ago, which an earlier run ended just now would not allow. */
  /* The narrow one is the narrowest window the canvas draws in (`NARROWEST` in tool/canvas-page.tsx); below it the page says it is too small. */
  for (const viewport of [VIEW, { width: 700, height: 800 }]) {
    await withNavLab(async ({ browser, fresh }) => {
      await fresh(async ({ base, labOut }) => {
        await neverSent(labOut);
        const scripted = scriptedAgent(labOut);
        const ctx = await browser.newContext({ viewport, deviceScaleFactor: PROOF ? 2 : 1 });
        const page = await ctx.newPage();
        try {
          await page.goto(`${base}/design-canvas/${SLUG}`);
          await ready(page);
          const began = new Date(Date.now() - 10 * 60_000).toISOString();
          for (const [name, setUp, wanted] of [
            ["since", () => agent.startWork(scripted.canvasDir, SLUG, { fresh: true, at: began }), /^Working since \d{1,2}:\d{2}(\s?[AP]M)?$/],
            ["step", () => scripted.step("Capturing screens", 3, 8), /^Capturing screens, 3 of 8$/],
            /* Quiet: work begun ten minutes ago whose last report is three minutes old. Set up whole, since the report of the
               case before may have begun the work anew at its own time, and a report never reads as earlier than the start. */
            ["quiet", () => {
              agent.startWork(scripted.canvasDir, SLUG, { fresh: true, at: began, session: null });
              agent.reportStep(scripted.canvasDir, SLUG, { text: "Capturing screens", done: 3, total: 8, at: new Date(Date.now() - 3 * 60_000).toISOString(), session: null });
            }, /^Last update \d{1,2}:\d{2}(\s?[AP]M)?$/],
            ["long step words", () => agent.reportStep(scripted.canvasDir, SLUG, { text: LONG, done: 30, total: 40 }), new RegExp(`^${LONG}, 30 of 40$`)],
          ]) {
            await setUp();
            const text = await until(`${name}: one message`, async () => {
              await page.evaluate(() => {
                const main = document.querySelector("[data-canvas-handoff-send]");
                main?.blur();
                main?.focus();
              });
              await sleep(250);
              const now = await read(page);
              return now && wanted.test(now) ? now : false;
            }, { timeout: 15_000, every: 500 });
            assert.equal(/\n| · /.test(text), false, `${name} at ${viewport.width}: one message, no stack: ${JSON.stringify(text)}`);
            if (PROOF && viewport.width >= 1000) {
              await sleep(400);
              await picture(page, `9-line-${name.replace(/ /g, "-")}`, ["[data-canvas-handoff]", "[data-canvas-cut-hint]"]);
            }
          }
          agent.finishWork(scripted.canvasDir, SLUG);
        } finally {
          await ctx.close();
        }
      });
    });
  }
});

/** A stand-in agent process that runs a tool through a shell, as an agent does, and stays until killed. */
function standInAgent(dir, canvasDir) {
  mkdirSync(dir, { recursive: true });
  const tool = path.join(dir, "take.mjs");
  writeFileSync(tool, `const s = await import(${JSON.stringify(pathToFileURL(path.join(SKILL, "tool", "agent-status.mjs")).href)});\ns.startWork(${JSON.stringify(canvasDir)}, ${JSON.stringify(SLUG)}, { fresh: true });\n`);
  const script = path.join(dir, "stand-in.mjs");
  writeFileSync(
    script,
    `import { spawnSync } from "node:child_process";\nspawnSync("/bin/sh", ["-c", ${JSON.stringify(`"${process.execPath}" "${tool}"`)}], { stdio: "inherit" });\nconsole.log("ran");\nsetInterval(() => {}, 1000);\n`,
  );
  const child = spawn(process.execPath, [script], { stdio: ["ignore", "pipe", "inherit"] });
  const ran = new Promise((done) => child.stdout.on("data", (chunk) => String(chunk).includes("ran") && done()));
  const exited = new Promise((done) => child.on("exit", done));
  return { child, ran, exited };
}
const hintText = async (page) => {
  await page.evaluate(() => {
    const main = document.querySelector("[data-canvas-handoff-send]");
    main?.blur();
    main?.focus();
  });
  await sleep(400);
  const hint = page.locator("[data-canvas-cut-hint]");
  if ((await hint.count()) === 0) return "";
  return ((await hint.first().textContent().catch(() => null)) ?? "").split("\n").join(" · ");
};

test("the agent's session ends mid-work: Working goes, Agent Stopped comes and stays across a reload, its line says why and when, nothing refreshes", { skip: browserSkip || process.platform === "win32", timeout: 300_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    await fresh(async ({ base, labOut }) => {
      await neverSent(labOut);
      const scripted = scriptedAgent(labOut);
      const ctx = await context(browser, "session-ends");
      const page = await ctx.newPage();
      const errors = watchErrors(page);
      let agentProcess = null;
      try {
        await page.goto(`${base}/design-canvas/${SLUG}`);
        await ready(page);
        const before = await drawn(page);
        agentProcess = standInAgent(path.join(labOut, "stand-in"), scripted.canvasDir);
        await agentProcess.ran;
        assert.ok(agent.readAgent(scripted.canvasDir, SLUG).session?.pid === agentProcess.child.pid, "the work is the stand-in agent's");
        scripted.step("Capturing screens", 3, 8);
        await until("working", async () => (await button(page))?.busy === true);
        scripted.recapture("welcome", "item-detail");
        await sleep(5000);
        assert.equal((await drawn(page)).welcome, before.welcome, "held while it works");

        /* The session ends: a closed terminal, a crash. */
        agentProcess.child.kill("SIGKILL");
        await agentProcess.exited;
        /* The round did not finish: Agent Stopped, with the reason under it, said by itself. */
        const STOPPED = /^Claude's session ended at \d{1,2}:\d{2}(\s?[AP]M)?, before the round was done\. Paste the prompt into your chat to finish it$/;
        await until("Agent Stopped", async () => {
          const now = await button(page);
          return now && now.state === "stopped" && now.words === "Claude Stopped" ? now : false;
        });
        const ended = await until("the line says why, and when the session ended", async () => {
          const text = await hintText(page);
          return STOPPED.test(text) ? text : false;
        });
        await picture(page, "10-agent-stopped-line", ["[data-canvas-handoff]", "[data-canvas-cut-hint]"]);
        /* A press on it opens the menu: the reason first, then Copy Prompt, and Clear Unsent while something was never sent. */
        await page.mouse.move(700, 450);
        await page.locator("[data-canvas-handoff-send]").click();
        await page.waitForSelector("[data-canvas-send-menu][data-open='true']");
        assert.equal((await page.locator("[data-canvas-send-summary]").textContent()).trim(), ended);
        const rows = (await page.locator("[data-canvas-send-menu] button").allTextContents()).map((one) => one.trim());
        assert.ok(JSON.stringify(rows) === JSON.stringify(["Copy Prompt"]) || JSON.stringify(rows) === JSON.stringify(["Copy Prompt", "Clear Unsent"]), JSON.stringify(rows));
        await sleep(400);
        await picture(page, "11-agent-stopped-menu", ["[data-canvas-handoff]", "[data-canvas-send-menu]"]);
        await page.locator("[data-canvas-send-copy]").click();
        await page.locator("[data-canvas-send-copy]", { hasText: /^Copied$/ }).waitFor({ timeout: 4000 });
        const copied = await page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
        if (copied !== null) assert.match(copied, /^An earlier Claude session on this canvas ended at .+ before its round was done\. Continue that round now/);
        await page.keyboard.press("Escape");
        await page.mouse.move(700, 450);
        await sleep(500);

        /* Nothing refreshes: the round did not finish. A round that stopped never reaches the page, a reload included: it is served
           the last passed round (passed-state.mjs). */
        await sleep(9000);
        assert.equal(await page.locator("[data-canvas-finished], [data-canvas-refreshing]").count(), 0);
        assert.equal((await drawn(page)).welcome, before.welcome);
        await page.reload();
        await ready(page);
        assert.equal((await drawn(page)).welcome, before.welcome, "a reload shows the last passed round, not the stopped round's pictures");
        assert.equal((await button(page))?.state, "stopped", "after a reload it is still Agent Stopped, until a new session works");
        assert.match(await hintText(page), STOPPED);
        assert.deepEqual(errors, []);
      } finally {
        agentProcess?.child.kill("SIGKILL");
        await keepVideo(page, ctx, "session-ends");
      }
    });
  });
});

test("silence: once the last report is over two minutes old the line says when it came, and nothing else changes", { skip: browserSkip, timeout: 200_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    await fresh(async ({ base, labOut }) => {
      await neverSent(labOut);
      const scripted = scriptedAgent(labOut);
      const ctx = await context(browser, null);
      const page = await ctx.newPage();
      try {
        const now = Date.now();
        agent.startWork(scripted.canvasDir, SLUG, { fresh: true, at: new Date(now - 10 * 60_000).toISOString(), session: null });
        agent.reportStep(scripted.canvasDir, SLUG, { text: "Capturing screens", done: 3, total: 8, at: new Date(now - 3 * 60_000).toISOString() });
        await page.goto(`${base}/design-canvas/${SLUG}`);
        await ready(page);
        const line = await until("the line with Last update", async () => {
          const text = await hintText(page);
          return /^Last update \d{1,2}:\d{2}( ?[AP]M)?$/.test(text) ? text : false;
        });
        assert.equal(line.includes("Working since"), false, "Last update alone");
        assert.equal((await button(page)).busy, true, "still at work");
        await picture(page, "13-last-update-hint", ["[data-canvas-handoff]", "[data-canvas-cut-hint]"]);
        assert.equal(await page.locator("[data-canvas-finished], [data-canvas-refreshing]").count(), 0);
      } finally {
        await ctx.close();
      }
    });
  });
});

test("no agent listening from the start: Copy Prompt; once an agent listens, Send to Agent", { skip: browserSkip, timeout: 200_000 }, async () => {
  await withNavLab(async ({ browser, fresh }) => {
    await fresh(async ({ base, labOut }) => {
      await neverSent(labOut);
      const scripted = scriptedAgent(labOut);
      const ctx = await context(browser, null);
      const page = await ctx.newPage();
      try {
        await page.goto(`${base}/design-canvas/${SLUG}`);
        await ready(page);
        const copy = await until("Copy Prompt before any press", async () => {
          const now = await button(page);
          return now?.state === "copy" ? now : { ok: false, ...now };
        });
        assert.match(copy.words, /^Copy Prompt\d+$/);
        assert.equal(await hintText(page), "Claude is not listening on this canvas. Paste the prompt into your chat");
        await picture(page, "15-no-agent-copy-prompt", ["[data-canvas-handoff]", "[data-canvas-cut-hint]"]);
        await page.mouse.move(700, 450);
        const stop = scripted.listen();
        try {
          const back = await until("Send to Agent once an agent listens", async () => {
            const now = await button(page);
            return now?.state === "rest" ? now : { ok: false, ...now };
          });
          assert.match(back.words, /^Send to Claude\d+$/);
        } finally {
          stop();
        }
      } finally {
        await ctx.close();
      }
    });
  });
});
