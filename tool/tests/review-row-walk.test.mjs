/**
 * The review row of the comments and the pins' numbers, in a real browser, on the lab canvas (lab-canvas.mjs), served by the
 * canvas's own server:
 *   - on every open and refresh, from every tab and device and at a section's or a screen's link, the row's counter says "1 of N",
 *     with the same N everywhere on the canvas (the notes that need the reviewer), and pressing it opens the pin numbered 1;
 *   - one count: walking the row with its arrows, position k always opens the pin that says k, across tabs and devices, forward
 *     and back;
 *   - Approve & Next from k opens k + 1, through the whole list, with Undo Approve, Dismiss and a new note mixed in, and nothing
 *     renumbers on the way;
 *   - an approved note is drawn only while it is open: after Approve its outline and pin are gone from the page, the row stays on
 *     its number and turns grey, the arrows back show it grey with Undo Approve, Undo makes it green again, and a refresh keeps
 *     approved notes hidden.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/review-row-walk.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";
import { buildLabCanvas } from "./lab-canvas.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
const { settle } = await import(pathToFileURL(path.join(SKILL, "tool", "design-ref", "render.mjs")).href);
/** Longer than the camera's glide, the pin's opening after it and the box's motion. */
const LANDED_MS = 1100;
/**
 * The page at rest: no finite animation running for a dozen frames. A view's empty state shows its own endless arrival motion (a
 * device the Design System has no parts for), which `settle` would wait on forever.
 */
const rest = (page) =>
  page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => done()));
    const deadline = performance.now() + 8000;
    for (let still = 0; still < 12 && performance.now() < deadline; ) {
      await frame();
      const moving = document.getAnimations().some((one) => (one.playState === "running" || one.playState === "pending") && one.effect?.getTiming?.().iterations !== Infinity);
      still = moving ? 0 : still + 1;
    }
  });

/**
 * What the page is doing when its top or its row does not show: whether it answers at all (a page caught in a loop does not), the
 * window, the too-small screen, the top bar's fold and box, and the errors and console errors seen so far.
 */
async function pageState(page, errors) {
  const read = page
    .evaluate(() => {
      const top = document.querySelector("[data-canvas-toolbar]");
      const box = top?.getBoundingClientRect();
      const style = top ? getComputedStyle(top) : null;
      return {
        width: window.innerWidth,
        tooSmall: Boolean(document.querySelector("[data-canvas-too-small]")),
        toolbars: document.querySelectorAll("[data-canvas-toolbar]").length,
        fold: top?.getAttribute("data-canvas-fold") ?? null,
        box: box ? [Math.round(box.left), Math.round(box.top), Math.round(box.width), Math.round(box.height)] : null,
        hidden: style ? `${style.visibility} ${style.opacity} ${style.display}` : null,
        row: Boolean(document.querySelector("[data-canvas-review-row]")),
        /* The failure screen in full: its stack names the component that stopped. */
        text: /The canvas stopped/.test(document.body.innerText) ? document.body.innerText.slice(0, 4000) : document.body.innerText.slice(0, 160),
      };
    })
    .catch((error) => ({ error: error.message.split("\n")[0] }));
  const state = await Promise.race([read, new Promise((done) => setTimeout(() => done({ answers: false }), 5000))]);
  return JSON.stringify({ ...state, errors });
}

async function withLab(fn, { queues = false, prepare = null } = {}) {
  const out = mkdtempSync(path.join(tmpdir(), "canvas-review-row-"));
  const before = process.env.CANVAS_ANSWERS_FILE;
  try {
    const built = await buildLabCanvas({ out, queues });
    if (prepare) await prepare({ out, built });
    process.env.CANVAS_ANSWERS_FILE = path.join(out, "machine", "answers.json");
    await withPort(async (port) => {
      const { canvasApp, listen } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
      const app = await canvasApp({ projectRoot: out, recapture: () => null });
      const close = await listen(app.handle, port);
      const browser = await chromium.launch();
      try {
        await fn({ browser, base: `http://127.0.0.1:${port}`, built });
      } finally {
        await browser.close();
        app.stop?.();
        await close();
      }
    });
  } finally {
    if (before === undefined) delete process.env.CANVAS_ANSWERS_FILE;
    else process.env.CANVAS_ANSWERS_FILE = before;
    rmSync(out, { recursive: true, force: true });
  }
}

/** What the page shows: the row's words and color, the open note, the number on its pin and its state. */
const read = (page) =>
  page.evaluate(() => {
    const open = document.querySelector("[data-canvas-pin-open]")?.getAttribute("data-canvas-pin-open") ?? null;
    const pin = open ? document.querySelector(`[data-canvas-pin="${open}"]`) : null;
    const label = document.querySelector("[data-canvas-review-row] [data-canvas-stepper] button[title='Go to this one']");
    const bar = document.querySelector("[data-canvas-review]");
    return {
      row: label?.textContent?.replace(/\s+/g, " ").trim() ?? null,
      bar: bar ? getComputedStyle(bar).backgroundColor : null,
      open,
      number: pin?.textContent?.trim() ?? null,
      tone: pin?.getAttribute("data-canvas-pin-tone") ?? null,
    };
  });
const position = (row) => {
  /* The counter is the place among all the review's items; the comments come first, so on a comment it is the comment's number. */
  const found = /^(\d+) of (\d+)$/.exec(row ?? "");
  return found ? { k: Number(found[1]), n: Number(found[2]) } : null;
};
async function openCanvas(browser, base, slug = "sample", hash = "") {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(`${base}/design-canvas/${slug}${hash}`);
  await page.waitForSelector("[data-canvas-toolbar]");
  await rest(page);
  return { context, page };
}
const press = async (page, locator) => {
  await locator.click();
  await page.waitForTimeout(LANDED_MS);
};
const label = (page) => page.locator("[data-canvas-review-row] [data-canvas-stepper] button[title='Go to this one']").first();
const arrow = (page, name) => page.locator(`[data-canvas-review-row] button[aria-label="${name}"]`).first();
const inBox = (page, name) => page.locator("[data-canvas-pin-open]").getByRole("button", { name }).first();
const GREEN = "rgb(43, 117, 85)";
const GREY = "rgb(92, 95, 95)";

test("every open and refresh starts the row at 1 of the same total, and its label opens the pin numbered 1", { skip: browserSkip, timeout: 900_000 }, async () => {
  await withLab(async ({ browser, base }) => {
    for (const slug of ["sample", "design-system"]) {
      const totals = new Set();
      const { context, page } = await openCanvas(browser, base, slug);
      const tabs = await page.evaluate(() =>
        /* A tab's label may carry a count after its name ("Cleanup (2 left)"), so a tab is found by the start of its label. */
        [...document.querySelectorAll("[data-canvas-toolbar] button[aria-pressed]")]
          .map((one) => ["Grouped Screens", "User Flows", "Exploration", "Design System", "Cleanup"].find((name) => one.textContent?.trim().startsWith(name)))
          .filter(Boolean),
      );
      const devices = await page.evaluate(() => [...document.querySelectorAll("[data-canvas-device]")].map((one) => one.getAttribute("data-canvas-device")));
      await context.close();
      if (slug === "design-system") assert.ok(tabs.includes("Cleanup"), `design-system: the Cleanup tab is walked (found ${tabs.join(", ")})`);
      for (const tab of tabs.length ? tabs : [null])
        for (const device of devices.length ? devices : ["desktop"]) {
          const { context: c, page: p } = await openCanvas(browser, base, slug);
          if (tab) await p.locator("[data-canvas-toolbar] button", { hasText: new RegExp(`^${tab}`) }).first().click();
          await rest(p);
          if (device !== "desktop") await p.locator(`[data-canvas-device="${device}"]`).click();
          await rest(p);
          for (const when of ["opened", "refreshed"]) {
            if (when === "refreshed") {
              await p.reload();
              await p.waitForSelector("[data-canvas-toolbar]");
              await rest(p);
            }
            const at = position((await read(p)).row);
            assert.ok(at, `${slug}, ${tab} ${device}, ${when}: the row shows`);
            assert.equal(at.k, 1, `${slug}, ${tab} ${device}, ${when}: the row starts at 1`);
            totals.add(at.n);
          }
          await press(p, label(p));
          const opened = await read(p);
          assert.equal(opened.number, "1", `${slug}, ${tab} ${device}: the label opens the pin numbered 1 (opened ${opened.open})`);
          await c.close();
        }
      for (const hash of slug === "sample" ? ["#items", "#item-list-phone", "#list-layout"] : []) {
        const { context: c, page: p } = await openCanvas(browser, base, slug, hash);
        assert.equal(position((await read(p)).row)?.k, 1, `${slug}${hash}: the row starts at 1`);
        totals.add(position((await read(p)).row)?.n);
        await c.close();
      }
      assert.equal(totals.size, 1, `${slug}: one total from every tab, device and link (${[...totals].join(", ")})`);
    }
  });
});

test("position k of the row opens the pin that says k, forward and back across tabs and devices", { skip: browserSkip, timeout: 900_000 }, async () => {
  await withLab(async ({ browser, base }) => {
    const { context, page } = await openCanvas(browser, base);
    await press(page, label(page));
    const first = await read(page);
    const { n } = position(first.row);
    const seen = [];
    let now = first;
    for (let step = 0; step < n; step += 1) {
      const at = position(now.row);
      assert.equal(now.number, String(at.k), `row ${now.row} opened ${now.open}, whose pin says ${now.number}`);
      seen.push(at.k);
      await press(page, arrow(page, "Next"));
      now = await read(page);
    }
    assert.deepEqual(seen, Array.from({ length: n }, (_, i) => i + 1), "Next walks 1, 2, 3 ... N");
    for (let step = 0; step < 6; step += 1) {
      await press(page, arrow(page, "Previous"));
      const back = await read(page);
      assert.equal(back.number, String(position(back.row).k), `Previous: ${back.row} opened pin ${back.number}`);
    }
    await context.close();
  });
});

test("Approve & Next from k opens k + 1 through the whole list, with Undo, Dismiss and a new note mixed in, and nothing renumbers", { skip: browserSkip, timeout: 900_000 }, async () => {
  await withLab(async ({ browser, base }) => {
    const { context, page } = await openCanvas(browser, base);
    await press(page, label(page));
    let now = await read(page);
    const { n } = position(now.row);
    const numbers = new Map();
    const opened = [];
    for (let guard = 0; guard < n + 10 && now.row; guard += 1) {
      const at = position(now.row);
      if (now.number !== String(at.k)) {
        /* Which tab and device the walk stands on, and what the page says, beside the failure. */
        const where = await page.evaluate(() => [...document.querySelectorAll('[data-canvas-toolbar] [aria-pressed="true"]')].map((one) => one.getAttribute("aria-label") ?? one.textContent.trim()));
        assert.fail(`row ${now.row} opened ${now.open}, whose pin says ${now.number}; shown: ${JSON.stringify(where)}; the page: ${await pageState(page, [])}`);
      }
      if (numbers.has(now.open)) assert.equal(numbers.get(now.open), now.number, `${now.open} keeps its number`);
      numbers.set(now.open, now.number);
      opened.push(at.k);
      /* Mixed in: take an approval back, then approve again; send one note back with new words; write a new note. */
      if (at.k === 3 && (await inBox(page, /^Undo Approve$/).count())) {
        await press(page, inBox(page, /^Undo Approve$/));
        assert.equal((await read(page)).tone, "green", "Undo Approve makes it wait again, green");
      }
      if (at.k === 5 && (await inBox(page, /^Dismiss$/).count())) {
        await press(page, inBox(page, /^Dismiss$/));
        await page.locator("[data-canvas-pin-open] textarea").fill("Still not right");
        await press(page, inBox(page, /^Send/));
        const after = await read(page);
        assert.equal(position(after.row)?.k, 5, "the row stays on the note sent back");
        await press(page, arrow(page, "Next"));
        now = await read(page);
        continue;
      }
      const next = inBox(page, /^Approve & Next$/);
      if (await next.count()) await press(page, next);
      else await press(page, arrow(page, "Next"));
      now = await read(page);
      if (now.row && position(now.row).k <= at.k) break;
    }
    assert.deepEqual(opened, Array.from({ length: opened.length }, (_, i) => i + 1), `Approve & Next opened ${opened.join(", ")}`);
    assert.ok(opened.length >= n - 1, `the walk went through the list (${opened.length} of ${n})`);
    await context.close();
  });
});

test("an approved note is drawn only while it is open, the row grey on it and green on a waiting one", { skip: browserSkip, timeout: 900_000 }, async () => {
  await withLab(async ({ browser, base }) => {
    const { context, page } = await openCanvas(browser, base);
    /* Walk to a note waiting for approval. */
    await press(page, label(page));
    let now = await read(page);
    for (let guard = 0; guard < 40 && !(await inBox(page, /^Approve$/).count()); guard += 1) {
      await press(page, arrow(page, "Next"));
      now = await read(page);
    }
    assert.equal(now.bar, GREEN, "the row is green on a waiting note");
    const id = now.open;
    const before = position(now.row);
    await press(page, inBox(page, /^Approve$/));
    const after = await read(page);
    assert.equal(after.open, null, "plain Approve closes the box");
    assert.equal(await page.locator(`[data-canvas-pin="${id}"]`).count(), 0, "its pin is gone from the page");
    assert.equal(await page.locator(`[data-canvas-outline-current]`).count(), 0, "and its outline");
    assert.deepEqual(position(after.row), before, "the row stays on its number");
    assert.equal(after.bar, GREY, "the row is grey on the approved note");
    await press(page, arrow(page, "Next"));
    await press(page, arrow(page, "Previous"));
    const back = await read(page);
    assert.equal(back.open, id, "Previous lands on it again");
    assert.equal(back.tone, "grey", "shown grey");
    assert.equal(back.bar, GREY);
    await press(page, inBox(page, /^Undo Approve$/));
    const undone = await read(page);
    assert.equal(undone.tone, "green");
    assert.equal(undone.bar, GREEN);
    /* Approve it again, refresh: approved notes stay hidden, none drawn grey. */
    await press(page, inBox(page, /^Approve$/));
    await page.reload();
    await page.waitForSelector("[data-canvas-toolbar]");
    await settle(page);
    assert.equal(await page.locator('[data-canvas-pin-tone="grey"]').count(), 0, "no approved note is drawn after a refresh");
    await context.close();
  });
});

test("the bar keeps comments, changed, new from left to right whichever is current, its arrows still, and never leaves the window", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(
    async ({ browser, base }) => {
      for (const width of [1440, 1024, 900, 800, 760, 700]) {
        const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        page.on("console", (message) => message.type() === "error" && errors.push(`console: ${message.text().slice(0, 200)}`));
        await page.goto(`${base}/design-canvas/sample`);
        await page.waitForSelector("[data-canvas-review-row]").catch(async (error) => {
          throw new Error(`${error.message.split("\n")[0]} (window ${width} wide; the page: ${await pageState(page, errors)})`);
        });
        await page.waitForTimeout(1500);
        assert.equal(await page.locator("text=The canvas stopped with an error").count(), 0, `${width} wide: the canvas draws, no failure screen (${await pageState(page, errors)})`);
        /** The kinds left to right by where they are on screen, the current one, the arrows' x, and whether the bar is inside the window. */
        const places = () =>
          page.evaluate(() => {
            const bar = document.querySelector("[data-canvas-review-row] [data-canvas-review]");
            const row = bar.getBoundingClientRect();
            const kinds = [...bar.querySelectorAll("[data-canvas-review-kind]")]
              .map((one) => ({ x: one.getBoundingClientRect().left, kind: one.getAttribute("data-canvas-review-kind") }))
              .sort((a, b) => a.x - b.x);
            const x = (name) => Math.round(bar.querySelector(`button[aria-label="${name}"]`).getBoundingClientRect().left * 10) / 10;
            return {
              order: kinds.map((one) => one.kind),
              current: bar.getAttribute("data-canvas-review"),
              arrows: [x("Previous"), x("Next")],
              inside: row.left >= -0.5 && row.right <= window.innerWidth + 0.5,
            };
          });
        const start = await places();
        assert.deepEqual([start.order, start.current], [["comments", "changed", "new"], "comments"], `${width} wide, comments current`);
        assert.ok(start.inside, `${width} wide: the bar is inside the window`);
        /* Every kind pressed at the widest and at a narrow width; the others are checked as drawn. */
        for (const kind of width === 1440 || width === 760 ? ["changed", "new", "comments"] : []) {
          await page.locator(`[data-canvas-review-kind="${kind}"]`).first().click();
          /* Frame by frame while it changes: never outside the window, the arrows where they were. */
          for (let frame = 0; frame < 12; frame += 1) {
            const now = await places();
            assert.ok(now.inside, `${width} wide, going to ${kind}: the bar stays inside the window`);
            assert.deepEqual(now.arrows, start.arrows, `${width} wide, going to ${kind}: the arrows hold still`);
            await page.waitForTimeout(16);
          }
          await page.waitForTimeout(600);
          const now = await places();
          assert.deepEqual([now.order, now.current], [["comments", "changed", "new"], kind], `${width} wide, ${kind} current`);
        }
        assert.equal(await page.locator("text=The canvas stopped with an error").count(), 0, `${width} wide: still drawn after the presses (${await pageState(page, errors)})`);
        await context.close();
      }
    },
    { queues: true },
  );
});

test("a note holding the agent's question can be deleted: gone from the row's count and numbering and from what the agent reads", { skip: browserSkip, timeout: 600_000 }, async () => {
  await withLab(async ({ browser, base }) => {
    const { context, page } = await openCanvas(browser, base);
    const before = position((await read(page)).row);
    await press(page, label(page));
    /* The notes holding a question come first in the row. */
    const asked = await read(page);
    assert.ok(await page.locator(`[data-canvas-pin-open="${asked.open}"] [data-canvas-question]`).count(), "the first item holds the agent's question");
    await press(page, inBox(page, /^Delete$/));
    assert.equal(await page.locator(`[data-canvas-pin="${asked.open}"]`).count(), 0, "its pin is gone");
    const after = position((await read(page)).row);
    assert.equal(after.n, before.n - 1, "the row counts one fewer");
    const records = await page.evaluate(async () => (await (await fetch("/api/design-canvas/comments?canvas=sample")).json()).comments.map((one) => one.id));
    assert.ok(!records.includes(asked.open), "the agent's next read no longer lists it");
    /* The numbering closes up: position k still opens the pin that says k. */
    await press(page, label(page));
    for (let step = 0; step < 3; step += 1) {
      const now = await read(page);
      assert.equal(now.number, String(position(now.row).k), `${now.row} opened pin ${now.number}`);
      await press(page, arrow(page, "Next"));
    }
    await context.close();
  });
});

/** The records as the server holds them. */
const records = (page, slug = "sample") => page.evaluate(async (canvas) => (await (await fetch(`/api/design-canvas/comments?canvas=${canvas}`)).json()).comments, slug);
const { asking } = await import(pathToFileURL(path.join(SKILL, "core", "note-state.mjs")).href);
/** What needs the reviewer now: a worked note not approved, or one holding the agent's open question. */
const needsReviewer = (one) => !one.removedAt && (!one.kind || one.kind === "note") && (one.consumedAt || asking(one)) && !one.approvedAt;

test("the list holds what needs the reviewer and what this visit decided: 1 of N, no skip by the arrows, Approve & Next skips a decided one, the length holds", { skip: browserSkip, timeout: 900_000 }, async () => {
  let unsent = null;
  await withLab(
    async ({ browser, base, built }) => {
      const { context, page } = await openCanvas(browser, base);
      const file = await records(page);
      const n = file.filter(needsReviewer).length;
      assert.deepEqual(position((await read(page)).row), { k: 1, n }, "the counter starts at 1 of the notes that need the reviewer");
      /* The arrows visit every place in turn; the notes visited are those that need the reviewer. */
      await press(page, label(page));
      const visited = [];
      for (let step = 0; step < n; step += 1) {
        const now = await read(page);
        assert.equal(position(now.row)?.k, step + 1, `Next walks every place in turn (at ${now.row})`);
        visited.push(now.open);
        await press(page, arrow(page, "Next"));
      }
      const withAgent = built.listed.find((one) => one.canvas === "sample" && one.state === "waiting" && one.id !== unsent)?.id;
      const approvedBefore = built.listed.find((one) => one.canvas === "sample" && one.state === "approved")?.id;
      for (const [id, what] of [
        [unsent, "a note not sent"],
        [withAgent, "a note with the agent"],
        [approvedBefore, "a note approved on an earlier visit"],
      ])
        assert.ok(id && !visited.includes(id), `${what} (${id}) is not in the list`);
      /* Not sent and with the agent: still drawn by their pins on the canvas. */
      const drawn = new Set();
      for (const tab of ["Grouped Screens", "User Flows", "Exploration"])
        for (const device of ["desktop", "tablet", "phone"]) {
          await page.locator("[data-canvas-toolbar] button", { hasText: new RegExp(`^${tab}`) }).first().click();
          await page.locator(`[data-canvas-device="${device}"]`).click();
          await rest(page);
          for (const id of await page.evaluate(() => [...document.querySelectorAll("[data-canvas-pin]")].map((one) => one.getAttribute("data-canvas-pin")))) drawn.add(id);
        }
      assert.ok(drawn.has(unsent), `the note not sent is drawn (${unsent})`);
      assert.ok(drawn.has(withAgent), `the note with the agent is drawn (${withAgent})`);
      assert.ok(!drawn.has(approvedBefore), "an approved note is drawn only while open");
      /* Approve & Next skips a note decided between: approve k + 1, back to k, Approve & Next lands on k + 2. */
      await press(page, label(page));
      let k = null;
      for (let guard = 0; guard < n - 2 && k === null; guard += 1) {
        const here = position((await read(page)).row).k;
        const offers = (await inBox(page, /^Approve$/).count()) > 0;
        await press(page, arrow(page, "Next"));
        if (offers && (await inBox(page, /^Approve$/).count()) > 0 && here + 2 <= n) k = here;
      }
      assert.ok(k !== null, "two worked notes side by side");
      await press(page, inBox(page, /^Approve$/));
      assert.deepEqual(position((await read(page)).row), { k: k + 1, n }, "a decision leaves the list's length as it was");
      await press(page, arrow(page, "Previous"));
      assert.equal(position((await read(page)).row).k, k);
      await press(page, inBox(page, /^Approve & Next$/));
      assert.deepEqual(position((await read(page)).row), { k: k + 2, n }, "Approve & Next skips the note decided between");
      /* Undo on the one skipped: the length holds. */
      await press(page, arrow(page, "Previous"));
      assert.equal(position((await read(page)).row).k, k + 1, "Previous never skips: back on the decided note");
      await press(page, inBox(page, /^Undo Approve$/));
      assert.deepEqual(position((await read(page)).row), { k: k + 1, n }, "an Undo leaves the list's length as it was");
      await context.close();
    },
    {
      /* One note made unsent: written, never handed off. */
      prepare: async ({ out, built }) => {
        const { commentPaths, readCommentFile, writeCommentFile } = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
        const paths = commentPaths(path.join(out, "design-canvas"), "sample");
        const file = await readCommentFile(paths);
        unsent = built.listed.find((one) => one.canvas === "sample" && one.state === "waiting")?.id ?? null;
        await writeCommentFile(paths, { ...file, comments: file.comments.map((one) => (one.id === unsent ? { ...one, handedOffAt: null } : one)) }, "the lab's comments", { removes: { reviewer: true } });
      },
    },
  );
});
