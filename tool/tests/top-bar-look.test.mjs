/**
 * The top of the canvas as the browser draws it, on the real page and the canvas's own server over the current-schema sample:
 *   - it is there from the first frame the page draws: the views, the divider, the devices and Comment, never a placeholder
 *     first, centered in the window; when Send to Agent arrives once the comments are read its groups slide to their new
 *     centered place over several frames, and under reduced motion they are placed at once; after Clear Unsent it is centered
 *     again with Comment alone;
 *   - the canvas switcher and the zoom bar are 44 high like the top, their middles level with its middle;
 *   - a view tab with nothing to show is clearly dimmer, rgb(121 124 124) against a quiet tab's rgb(182 183 183), white on hover
 *     and like any selected tab once chosen;
 *   - every word and icon on the top bar, the canvas switcher and the zoom bar draws in a solid color: no color with an alpha
 *     below 1, and no lowered opacity on it or on anything between it and its bar;
 *   - after a send an agent picked up, Send's main part is greyed text for a moment, not a button, at the width the pressed
 *     button had, and its arrow keeps its dark ink; then it is the pressed button again;
 *   - a press darkens the control under the pointer while it is down: the views, the devices, Comment, Send and its arrow, the
 *     zoom controls and the canvas switcher;
 *   - every form of Send's main part keeps the top centered once it has slid there: at rest with a count of one, two and three
 *     digits, Sending, Sent, the agent working with and without something to send, Sent while it works, Copy Prompt and Agent
 *     Stopped.
 *
 * Browser test: runs with DESIGN_REF_PORT set (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/top-bar-look.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const HARNESS = path.join(SKILL, "tool", "design-ref");
const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");

/** Every frame the page draws, from its first: what the top of the canvas holds and where its first view tab starts. */
const WATCH_FRAMES = () => {
  window.__topFrames = [];
  const look = () => {
    const top = document.querySelector("[data-canvas-toolbar]");
    const visible = (one) => {
      const rect = one.getBoundingClientRect();
      const style = getComputedStyle(one);
      return rect.width > 0 && style.visibility !== "hidden" && Number(style.opacity) > 0 && !one.closest("[aria-hidden='true']");
    };
    let shownAll = true;
    for (let at = top; at && at !== document.body; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.visibility === "hidden" || Number(style.opacity) < 1) shownAll = false;
    }
    const buttons = top ? [...top.querySelectorAll("button")].filter(visible) : [];
    const first = top?.querySelector("[data-canvas-bar] button");
    window.__topFrames.push({
      at: performance.now(),
      canvas: Boolean(document.querySelector("[data-canvas-chrome]")),
      top: Boolean(top),
      shownAll,
      placeholder: Boolean(document.querySelector("[data-canvas-toolbar-loading]")),
      names: buttons.map((one) => one.getAttribute("aria-label") ?? one.textContent.trim()),
      left: first ? Math.round(first.getBoundingClientRect().left * 100) / 100 : null,
      send: Boolean(top?.querySelector("[data-canvas-handoff]")),
      center: top ? (top.getBoundingClientRect().left + top.getBoundingClientRect().right) / 2 : null,
      mid: window.innerWidth / 2,
    });
    if (window.__topFrames.length < 2000) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
};

/** Every word and icon on the three bars: its color's alpha and the lowest opacity on it or between it and its bar. */
const READ_SOLID = () => {
  const bars = [
    ["top", document.querySelector("[data-canvas-toolbar]")],
    ["switcher", document.querySelector("[data-canvas-switcher] > div")],
    ["zoom", document.querySelector("[data-canvas-zoombar]")],
  ];
  const alpha = (color) => {
    const match = color.match(/rgba?\(([^)]+)\)/);
    if (!match) return 1;
    const parts = match[1].split(/[\s,/]+/).filter(Boolean);
    return parts.length > 3 ? Number(parts[3]) : 1;
  };
  const out = [];
  for (const [name, bar] of bars) {
    if (!bar) continue;
    for (const one of bar.querySelectorAll("*")) {
      if (one.closest("[aria-hidden='true']") && !one.closest("svg")) continue;
      const words = [...one.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
      const icon = one.tagName.toLowerCase() === "svg";
      if (!words && !icon) continue;
      if (one.getBoundingClientRect().width === 0) continue;
      let opacity = 1;
      for (let at = one; at && at !== bar.parentElement; at = at.parentElement) opacity = Math.min(opacity, Number(getComputedStyle(at).opacity));
      const color = getComputedStyle(one).color;
      out.push({ bar: name, what: icon ? "icon" : one.textContent.trim().slice(0, 30), color, alpha: alpha(color), opacity });
    }
  }
  return out;
};

test("the top of the canvas: first frame, no jump, the dimmer empty tab, solid colors, the sent state and the press", { skip: browserSkip, timeout: 600_000 }, async (t) => {
  const { sampleProject, startCanvas } = await import(pathToFileURL(path.join(HARNESS, "current.mjs")).href);
  const { settle } = await import(pathToFileURL(path.join(HARNESS, "render.mjs")).href);
  const project = sampleProject();
  const rounds = path.join(project.canvasDir, "rounds", "sample");
  const listen = () => writeFileSync(path.join(rounds, `listening-${process.pid}.json`), `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`);
  const seen = {};
  await withPort(async (port) => {
    const canvas = await startCanvas({ port, project });
    const browser = await chromium.launch();
    try {
      /* The load, frame by frame, then Clear Unsent. Nothing in this lab was sent: its notes are marked so, as notes the reviewer
         wrote and never sent (a record with no `handedOffAt` counts as sent, and Clear Unsent keeps it). */
      project.resetComments();
      {
        const file = path.join(project.canvasDir, "comments", "sample.json");
        const data = JSON.parse(readFileSync(file, "utf8"));
        data.comments = data.comments.map((one) => (one.consumedAt ? one : { ...one, handedOffAt: null }));
        writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
      }
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
      await page.addInitScript(WATCH_FRAMES);
      await page.goto(`${canvas.base}/design-canvas/sample`);
      await page.waitForSelector("[data-canvas-handoff]");
      await settle(page);
      await page.waitForTimeout(400);
      seen.load = await page.evaluate(() => window.__topFrames);
      /* The bars beside the top: their height and their middle, against the top's. */
      seen.sides = await page.evaluate(() =>
        ["[data-canvas-toolbar] > [data-canvas-bar]", "[data-canvas-switcher] > div", "[data-canvas-zoombar]"].map((selector) => {
          const box = document.querySelector(selector).getBoundingClientRect();
          return { selector, height: box.height, middle: box.top + box.height / 2 };
        }),
      );

      /* The same load under reduced motion. */
      const still = await browser.newPage({ viewport: { width: 1600, height: 1000 }, reducedMotion: "reduce" });
      await still.addInitScript(WATCH_FRAMES);
      await still.goto(`${canvas.base}/design-canvas/sample`);
      await still.waitForSelector("[data-canvas-handoff]");
      await still.waitForTimeout(600);
      seen.reduced = await still.evaluate(() => window.__topFrames);
      await still.close();

      /* The words and icons at rest, with something to send. */
      seen.solid = await page.evaluate(READ_SOLID);

      /* The empty tab: on the phone this sample has no screens, so every tab but the one in view is empty. */
      const quiet = await page.locator("[data-canvas-bar] button[aria-pressed='false']:not([data-canvas-tab-empty]):not([data-canvas-device])").first();
      seen.quiet = (await quiet.count()) ? await quiet.evaluate((one) => getComputedStyle(one).color) : null;
      await page.locator('[data-canvas-device="phone"]').click();
      await settle(page);
      const empty = page.locator("[data-canvas-bar] [data-canvas-tab-empty][aria-pressed='false']").first();
      seen.empty = await empty.evaluate((one) => getComputedStyle(one).color);
      await empty.hover();
      await page.waitForTimeout(400);
      seen.emptyHover = await empty.evaluate((one) => getComputedStyle(one).color);
      await page.mouse.move(800, 600);
      await empty.click();
      await settle(page);
      seen.emptyChosen = await page.locator("[data-canvas-bar] button[aria-pressed='true']:not([data-canvas-device])").evaluate((one) => ({ color: getComputedStyle(one).color, background: getComputedStyle(one).backgroundColor }));
      await page.locator('[data-canvas-device="desktop"]').click();
      await settle(page);

      /* A press darkens the control under the pointer, on every kind of control the bars hold. */
      const pressAt = async (locator) => {
        const box = await locator.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.waitForTimeout(300);
        const before = await locator.evaluate((one) => getComputedStyle(one).filter);
        await page.mouse.down();
        await page.waitForTimeout(60);
        const during = await locator.evaluate((one) => getComputedStyle(one).filter);
        await page.mouse.move(5, 500);
        await page.mouse.up();
        return { before, during };
      };
      seen.press = {};
      const presses = {
        view: page.locator("[data-canvas-bar] button:not([data-canvas-device])").first(),
        device: page.locator('[data-canvas-device="tablet"]'),
        comment: page.locator("[data-canvas-comment]"),
        send: page.locator("button[data-canvas-handoff-send]"),
        arrow: page.locator('[data-canvas-toolbar] [aria-label="More send options"]'),
        zoom: page.locator('[data-canvas-zoombar] [aria-label="Zoom out"]'),
        switcher: page.locator("[data-canvas-switcher] > div button").first(),
      };
      for (const [name, locator] of Object.entries(presses)) if (await locator.count()) seen.press[name] = await pressAt(locator);

      /* Send leaves after Clear Unsent (nothing in this lab was sent): the top is centered again. */
      await page.locator('[data-canvas-toolbar] [aria-label="More send options"]').click();
      await page.locator("[data-canvas-toolbar] button", { hasText: "Clear Unsent" }).click();
      await page.locator("[data-canvas-toolbar] [data-canvas-send-clear]", { hasText: /^Clear \d+ unsent .*\?$/ }).click();
      await page.waitForSelector("[data-canvas-handoff]", { state: "detached", timeout: 10_000 });
      await settle(page);
      await page.waitForTimeout(400);
      seen.clearedOff = await page.evaluate(() => {
        const box = document.querySelector("[data-canvas-toolbar]").getBoundingClientRect();
        return (box.left + box.right) / 2 - window.innerWidth / 2;
      });
      seen.clearedNames = await page.locator("[data-canvas-actions] button").evaluateAll((all) => all.map((one) => one.textContent.trim()));
      await page.close();

      /* After a send a waiting agent picked up. */
      project.resetComments();
      rmSync(rounds, { recursive: true, force: true });
      mkdirSync(rounds, { recursive: true });
      listen();
      const sent = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
      await sent.goto(`${canvas.base}/design-canvas/sample`);
      await sent.waitForSelector("button[data-canvas-handoff-send]");
      await settle(sent);
      listen();
      const pressed = await sent.locator("button[data-canvas-handoff-send]").evaluate((one) => ({ state: one.getAttribute("data-canvas-handoff-send"), width: one.getBoundingClientRect().width }));
      await sent.locator("button[data-canvas-handoff-send]").click();
      await sent.waitForSelector('[data-canvas-handoff-send="sent"]', { timeout: 10_000 });
      /* Sent is a moment's confirmation (`SENT_MS`, 1500 ms), read once its colors have settled and while it is still shown. */
      await sent.waitForTimeout(400);
      seen.sent = await sent.evaluate(() => {
        const main = document.querySelector('[data-canvas-handoff-send="sent"]');
        const arrow = document.querySelector('[data-canvas-toolbar] [aria-label="More send options"]');
        const box = document.querySelector("[data-canvas-toolbar]").getBoundingClientRect();
        if (!main) return null;
        return {
          tag: main.tagName,
          tabIndex: main.tabIndex,
          words: main.textContent.trim(),
          color: getComputedStyle(main).color,
          cursor: getComputedStyle(main).cursor,
          arrow: getComputedStyle(arrow).color,
          pill: getComputedStyle(main.parentElement).backgroundColor,
          width: main.getBoundingClientRect().width,
          off: (box.left + box.right) / 2 - window.innerWidth / 2,
        };
      });
      seen.sentSolid = await sent.evaluate(READ_SOLID);
      seen.sentPressed = pressed;
      /* Past the moment: everything waiting went to the agent, which has not begun, so Sent stands, at its own width. */
      await sent.waitForTimeout(1_800);
      seen.sentAfter = await sent.evaluate(() => {
        const main = document.querySelector("[data-canvas-handoff-send]");
        const box = document.querySelector("[data-canvas-toolbar]").getBoundingClientRect();
        return { tag: main?.tagName ?? null, state: main?.getAttribute("data-canvas-handoff-send") ?? null, width: main?.getBoundingClientRect().width ?? 0, off: (box.left + box.right) / 2 - window.innerWidth / 2 };
      });
      await sent.close();

      /* Every form of Send, each on a fresh page: the views' left edge and the top's box. */
      const agent = await import(pathToFileURL(path.join(SKILL, "tool", "agent-status.mjs")).href);
      const commentsFile = path.join(project.canvasDir, "comments", "sample.json");
      const notes = (count) => {
        project.resetComments();
        const data = JSON.parse(readFileSync(commentsFile, "utf8"));
        const model = data.comments.find((one) => one.id === "c4");
        data.comments = Array.from({ length: count }, (_, at) => ({ ...model, id: `n${at + 1}`, note: `Note ${at + 1}`, handedOffAt: null, consumedAt: null, answer: undefined }));
        data.maxId = count;
        writeFileSync(commentsFile, `${JSON.stringify(data, null, 2)}\n`);
      };
      const working = (on) => {
        rmSync(path.join(project.canvasDir, "rounds", "sample", "agent.json"), { force: true });
        if (on) agent.startWork(project.canvasDir, "sample", { fresh: true, session: null });
      };
      const place = (page) =>
        page.evaluate(() => {
          const top = document.querySelector("[data-canvas-toolbar]").getBoundingClientRect();
          return { off: (top.left + top.right) / 2 - window.innerWidth / 2 };
        });
      seen.forms = {};
      const form = async (name, count, busy, act, listening = true) => {
        notes(count);
        rmSync(rounds, { recursive: true, force: true });
        mkdirSync(rounds, { recursive: true });
        /* A wait listening, so Send is offered; without one the button offers Copy Prompt. */
        if (listening) listen();
        working(busy);
        const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
        try {
          await page.goto(`${canvas.base}/design-canvas/sample`);
          await page.waitForSelector("[data-canvas-handoff-send]");
          await page.waitForTimeout(800);
          if (act) await act(page);
          await page.waitForTimeout(400);
          seen.forms[name] = { ...(await place(page)), state: await page.locator("[data-canvas-handoff-send]").getAttribute("data-canvas-handoff-send") };
        } finally {
          await page.close();
        }
      };
      const press = (answer) => async (page) => {
        await page.route(/\/api\/design-canvas\/comments\?/, async (route) => {
          const request = route.request();
          if (request.method() !== "POST" || !/"handoff":true/.test(request.postData() ?? "")) return route.continue();
          if (answer === null) return;
          await route.fulfill({ json: { at: new Date().toISOString(), listening: answer } });
        });
        await page.locator("button[data-canvas-handoff-send]").click();
        await page.waitForTimeout(answer === null ? 200 : 700);
      };
      await form("rest, 1", 1, false);
      await form("rest, 12", 12, false);
      await form("rest, 120", 120, false);
      await form("sending", 1, false, press(null));
      await form("sent", 1, false, press(true));
      await form("working, nothing to send", 0, true);
      await form("working, 3 to send", 3, true);
      await form("sent while working", 3, true, press(false));
      await form("no agent, 3", 3, false, null, false);
      /* The agent stopped mid-round, as the status address says it (its session found gone before the round was done). */
      await form("agent stopped, 3", 3, false, async (page) => {
        await page.route(/\/api\/design-canvas\/agent\?/, (route) =>
          route.fulfill({ json: { working: false, listening: false, startedAt: new Date(Date.now() - 600_000).toISOString(), finishedAt: null, step: null, queued: 0, sessionEndedAt: new Date().toISOString(), questions: null, late: null } }),
        );
        await page.waitForSelector("[data-canvas-handoff-send='stopped']", { timeout: 15_000 });
      }, false);
      working(false);
    } finally {
      await browser.close();
      await canvas.close();
      project.remove();
    }
  });

  await t.test("the bar is there whole and centered from the first frame, with no placeholder, and slides when Send arrives", () => {
    const frames = seen.load.filter((one) => one.canvas);
    assert.ok(frames.length > 5, `frames recorded: ${seen.load.length}`);
    assert.equal(seen.load.filter((one) => one.placeholder).length, 0, "no placeholder in any frame");
    const first = frames[0];
    assert.ok(first.top && first.shownAll, JSON.stringify(first));
    for (const name of ["Desktop screens", "Tablet screens", "Phone screens", "Comment"]) assert.ok(first.names.includes(name), JSON.stringify(first.names));
    assert.ok(Math.abs(first.center - first.mid) <= 0.5, `centered in the first frame: ${first.center} against ${first.mid}`);
    const withSend = frames.findIndex((one) => one.send);
    assert.ok(withSend > 0, "Send arrives after the first frame, once the comments are read");
    /* A slide, not a jump: the views pass through several places between Send's arrival and their new one. */
    const after = new Set(frames.slice(withSend - 1).map((one) => one.left));
    assert.ok(after.size >= 4, `the views' left edge from Send's arrival: ${[...after].join(", ")}`);
    const last = frames[frames.length - 1];
    assert.ok(Math.abs(last.center - last.mid) <= 0.5, `centered once it has slid: ${last.center} against ${last.mid}`);
  });

  await t.test("under reduced motion the groups are placed at once when Send arrives", () => {
    const frames = seen.reduced.filter((one) => one.canvas);
    const withSend = frames.findIndex((one) => one.send);
    assert.ok(withSend > 0);
    assert.equal(new Set(frames.slice(withSend).map((one) => one.left)).size, 1, "no slide");
  });

  await t.test("the canvas switcher and the zoom bar are 44 high like the top, their middles level with its middle", () => {
    const [top, ...sides] = seen.sides;
    assert.equal(top.height, 44);
    for (const one of sides) {
      assert.equal(one.height, 44, one.selector);
      assert.ok(Math.abs(one.middle - top.middle) <= 0.5, `${one.selector}: ${one.middle} against ${top.middle}`);
    }
  });

  await t.test("after Clear Unsent the top is centered again, Comment alone in its group", () => {
    assert.ok(Math.abs(seen.clearedOff) <= 0.5, `off center by ${seen.clearedOff}`);
    assert.deepEqual(seen.clearedNames, ["Comment"]);
  });

  await t.test("an empty tab is clearly dimmer, white on hover, and like any chosen tab once chosen", () => {
    if (seen.quiet) assert.equal(seen.quiet, "rgb(182, 183, 183)");
    assert.equal(seen.empty, "rgb(121, 124, 124)");
    assert.equal(seen.emptyHover, "rgb(255, 255, 255)");
    assert.equal(seen.emptyChosen.color, "rgb(255, 255, 255)");
  });

  await t.test("every word and icon on the top bar, the switcher and the zoom bar is a solid color at full opacity", () => {
    for (const read of [seen.solid, seen.sentSolid]) {
      assert.ok(read.some((one) => one.bar === "top") && read.some((one) => one.bar === "zoom"), JSON.stringify(read));
      const faint = read.filter((one) => one.alpha < 1 || one.opacity < 1);
      assert.deepEqual(faint, []);
    }
  });

  await t.test("after a send, Send's main part is greyed text, not a button, at the pressed width for a moment, then Sent at its own width while the agent has not begun", () => {
    assert.ok(seen.sent, "Sent is shown while its moment lasts");
    assert.equal(seen.sent.tag, "SPAN");
    assert.equal(seen.sent.tabIndex, -1);
    assert.match(seen.sent.words, /^Sent to Claude\d+$/);
    assert.equal(seen.sent.color, "rgb(115, 119, 119)");
    assert.equal(seen.sent.cursor, "default");
    assert.notEqual(seen.sent.arrow, seen.sent.color);
    assert.ok(Math.abs(seen.sent.off) <= 0.5, `centered while Sent shows: off by ${seen.sent.off}`);
    assert.ok(Math.abs(seen.sent.width - seen.sentPressed.width) <= 0.5, `Sent ${seen.sent.width} wide against the pressed ${seen.sentPressed.width}`);
    assert.deepEqual({ tag: seen.sentAfter.tag, state: seen.sentAfter.state }, { tag: "SPAN", state: "sent" });
    assert.ok(seen.sentAfter.width < seen.sentPressed.width - 0.5, `Sent stands at its own width: ${seen.sentAfter.width} against the pressed ${seen.sentPressed.width}`);
    assert.ok(Math.abs(seen.sentAfter.off) <= 0.5, `centered once Sent stands: off by ${seen.sentAfter.off}`);
  });

  await t.test("every form of Send's main part keeps the top centered once it has slid there", () => {
    const forms = Object.entries(seen.forms);
    assert.deepEqual(
      forms.map(([name, one]) => [name, one.state]),
      [
        ["rest, 1", "rest"],
        ["rest, 12", "rest"],
        ["rest, 120", "rest"],
        ["sending", "sending"],
        ["sent", "sent"],
        ["working, nothing to send", "working"],
        ["working, 3 to send", "working-send"],
        ["sent while working", "sent"],
        ["no agent, 3", "copy"],
        ["agent stopped, 3", "stopped"],
      ],
    );
    for (const [name, one] of forms) assert.ok(Math.abs(one.off) <= 0.5, `${name}: off center by ${one.off}`);
  });

  await t.test("a press darkens every kind of control while the pointer is down", () => {
    for (const name of ["view", "device", "comment", "send", "arrow", "zoom", "switcher"]) {
      const press = seen.press[name];
      assert.ok(press, `${name} was found`);
      assert.match(press.during, /brightness\(0.88\)/, `${name}: ${JSON.stringify(press)}`);
      assert.doesNotMatch(press.before, /brightness/, `${name}: ${JSON.stringify(press)}`);
    }
  });
});
