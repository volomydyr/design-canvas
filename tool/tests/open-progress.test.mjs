/**
 * A web Open's progress page (tool/server/open-progress.mjs, its card in open-replay.js): a person's press is answered at once with
 * the canvas's own page while the app is slow, its line follows the Open, and it ends on the app's own page in the frame's state
 * at the Open's own address, or on one plain sentence when the Open cannot get there. A tool's visit (the check's proof of Open)
 * never sees it. The browser tests run when CANVAS_TEST_PROJECT names a project with playwright.
 */
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createOpenProgress, OPEN_PROGRESS_PATH, PRESS_COOKIE, PROGRESS_COOKIE, progressAsked, stepWords, withoutPressMark, WORDS } from "../server/open-progress.mjs";
import { openPage } from "../server/simulator.mjs";
import { startSlowApp } from "./fixtures/open-progress/slow-app.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PRESS = { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", "sec-fetch-user": "?1", "sec-fetch-site": "same-origin" };

test("only a person's press from the canvas gets the progress page: a tool's visit, a typed address and a script go straight on", () => {
  const asked = (headers, method = "GET") => progressAsked(new Request("http://localhost:4100/a?design-canvas-open=c~f", { method, headers, ...(method === "GET" ? {} : { body: "x" }) }));
  assert.equal(asked(PRESS), true);
  assert.equal(asked({ ...PRESS, "sec-fetch-site": "same-site" }), true, "a door on another port of this machine");
  assert.equal(asked({ ...PRESS, "sec-fetch-site": "none" }), false, "a typed address, or a tool's goto");
  assert.equal(asked({ ...PRESS, "sec-fetch-user": "" }), false, "a page's own load or reload");
  assert.equal(asked({ ...PRESS, "sec-fetch-site": "cross-site" }), false, "another site's link");
  assert.equal(asked({ ...PRESS, "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" }), false, "a script's request");
  assert.equal(asked({ "sec-fetch-mode": "navigate", "sec-fetch-site": "same-origin" }), false, "no destination or press said");
  assert.equal(asked(PRESS, "POST"), false);
});

test("a browser that sends no Sec-Fetch-User (Safari) is told a press by the Open button's mark, for that frame only, and the app never sees the mark", async () => {
  const NO_USER = { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", "sec-fetch-site": "same-origin" };
  const at = (frame = "c~f") => `http://localhost:4100/a?design-canvas-open=${encodeURIComponent(frame)}`;
  const asked = (headers, url = at()) => progressAsked(new Request(url, { headers }));
  assert.equal(asked(NO_USER), false, "no press said");
  assert.equal(asked({ ...NO_USER, cookie: `a=1; ${PRESS_COOKIE}=${encodeURIComponent("c~f")}` }), true, "the button's mark for this frame");
  assert.equal(asked({ ...NO_USER, cookie: `${PRESS_COOKIE}=${encodeURIComponent("c~g")}` }), false, "a mark for another frame");
  assert.equal(asked({ ...NO_USER, "sec-fetch-site": "none", cookie: `${PRESS_COOKIE}=${encodeURIComponent("c~f")}` }), false, "a typed address, mark or not");
  assert.equal(asked({ ...NO_USER, "sec-fetch-site": "cross-site", cookie: `${PRESS_COOKIE}=${encodeURIComponent("c~f")}` }), false, "another site's link");
  assert.equal(asked({ ...NO_USER, cookie: `${PRESS_COOKIE}=c~f` }, "http://localhost:4100/a"), false, "an address that opens no frame");
  /* The mark goes no further than the canvas server. */
  const kept = withoutPressMark(new Request(at(), { headers: { cookie: `a=1; ${PRESS_COOKIE}=c%7Ef; b=2` } }));
  assert.equal(kept.headers.get("cookie"), "a=1; b=2");
  assert.equal(withoutPressMark(new Request(at(), { headers: { cookie: `${PRESS_COOKIE}=c%7Ef` } })).headers.get("cookie"), null);
  const posted = withoutPressMark(new Request("http://localhost:4100/api", { method: "POST", body: "x", headers: { cookie: `${PRESS_COOKIE}=c%7Ef` } }));
  assert.equal(await posted.text(), "x");
  /* One press, one progress page: its answer takes the mark back. */
  const page = createOpenProgress().begin(new Request(at(), { headers: { ...NO_USER, cookie: `${PRESS_COOKIE}=c%7Ef` } }), { label: "F", work: () => new Promise(() => {}) });
  assert.ok(page.headers.getSetCookie().includes(`${PRESS_COOKIE}=; Path=/; Max-Age=0; SameSite=Strict`));
  /* The viewer leaves the mark under the same name. */
  const viewer = readFileSync(path.join(HERE, "..", "..", "core", "types.ts"), "utf8");
  assert.equal(/export const PRESS_COOKIE = "([^"]+)"/.exec(viewer)?.[1], PRESS_COOKIE);
});

test("each step reads as what is being done, with the control's own label, and never a selector", () => {
  assert.equal(stepWords({ click: "Save" }), "pressing “Save”");
  assert.equal(stepWords({ click: "css=.save" }), "pressing a control");
  assert.equal(stepWords({ fill: "Email", with: "a@b.c" }), "typing in “Email”");
  assert.equal(stepWords({ hover: "Menu" }), "pointing at “Menu”");
  assert.equal(stepWords({ press: "Enter" }), "pressing the Enter key");
  assert.equal(stepWords({ waitText: "Saved" }), "waiting for “Saved”");
  assert.equal(stepWords({ scroll: "tag=list" }), "scrolling the page");
  assert.equal(stepWords({ closeWelcome: true }), "closing the welcome message");
  assert.match(stepWords({ click: "x".repeat(80) }), /^pressing “x{47}…”$/);
  for (const line of Object.values(WORDS)) {
    assert.doesNotMatch(line, /[—–]/, line);
    assert.doesNotMatch(line, /\.$/, line);
    assert.doesNotMatch(line, /localhost|:\d{2,5}\b|\/design-canvas/, line);
  }
});

test("the device Open page keeps its look and words: the shared look changes none of it", () => {
  const html = openPage({ asked: "/a", label: "Trips", icon: null, device: "ios" });
  /* The dark look keeps its values, now held in the page's theme variables (light mode draws the same parts lighter). */
  assert.match(html, /:root, :host \{ --canvas-ground: hsl\(192 12% 13%\);[^}]*--look-card: hsl\(192 12% 17%\);/);
  assert.match(html, /body \{ margin: 0; min-height: 100vh; display: grid; place-items: center; background: var\(--canvas-ground\)/);
  assert.match(html, /main \{ width: min\(440px, calc\(100vw - 48px\)\); padding: 32px; border-radius: 20px; background: var\(--look-card\);/);
  assert.match(html, /Opening in the iOS Simulator/);
  assert.match(html, /state\.style\.background = "hsl\(0 72% 52%\)";/);
  assert.match(html, /state\.style\.background = "hsl\(152 58% 38%\)";/);
});

test("the store: the press answers at once, the poll follows the work, the page goes to that tab's next load only, once", async () => {
  const progress = createOpenProgress();
  let finish;
  const work = new Promise((done) => (finish = done));
  const url = "http://localhost:4100/a?design-canvas-open=c~f";
  const started = Date.now();
  const page = progress.begin(new Request(url, { headers: PRESS }), { label: "Trips <List>", work: (onPhase) => work.then((answer) => (onPhase("prepare"), answer)) });
  assert.ok(Date.now() - started < 200);
  const html = await page.text();
  assert.match(html, /<title>Opening Trips &#60;List&#62;<\/title>/);
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  const token = /const token = "([0-9a-f]{32})"/.exec(html)[1];
  const poll = (seen = "") => progress.answer(new Request(`http://localhost:4100${OPEN_PROGRESS_PATH}?token=${token}&seen=${seen}`)).then((one) => one.json());
  assert.deepEqual(await poll(), { phase: "app" });
  const waiting = poll("app");
  finish(new Response("<html><head></head><body>app</body></html>", { headers: { "content-type": "text/html" } }));
  const woke = await waiting;
  assert.ok(["prepare", "ready"].includes(woke.phase), "a long poll wakes when the work moves on");
  assert.equal(woke.phase === "ready" ? woke.phase : (await poll(woke.phase)).phase, "ready");
  const load = (cookie, at = url) => progress.handOff(new Request(at, { headers: { cookie } }));
  assert.equal(load(`${PROGRESS_COOKIE}=${"0".repeat(32)}`), null, "another token");
  assert.equal(load(`${PROGRESS_COOKIE}=${token}`, "http://localhost:4100/b"), null, "another address");
  const handed = load(`a=1; ${PROGRESS_COOKIE}=${token}`);
  assert.equal(await handed.text(), "<html><head></head><body>app</body></html>");
  assert.ok(handed.headers.getSetCookie().includes(`${PROGRESS_COOKIE}=; Path=/; Max-Age=0; SameSite=Strict`), "the mark is cleared");
  assert.equal(load(`${PROGRESS_COOKIE}=${token}`), null, "once");
  assert.equal(progress.size(), 0);
  assert.equal((await progress.answer(new Request(`http://localhost:4100${OPEN_PROGRESS_PATH}?token=${token}&retry=1`, { method: "POST", headers: { origin: "http://evil.test" }, body: "" }))).status, 403);
});

/* ------------------------------------------------------------------ through the canvas server */

/** A throwaway project whose canvas holds the fixture app's frames; resolves to `{ root, canvas, base, close }`. */
async function canvasFor(appUrl, { storageState = false, pictures = false } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "open-progress-"));
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "project"), { recursive: true });
  const screens = [
    { id: "packed", label: "Bag Packed", route: "/wizard", steps: [{ click: "Next" }, { click: "Finish" }], expect: ["All packed"] },
    { id: "plain", label: "First Part", route: "/wizard", expect: ["First part"] },
    { id: "gone", label: "Missing Control", route: "/wizard", steps: [{ click: "Unpack", seconds: 1 }] },
    { id: "locked", label: "Locked Page", route: "/locked" },
  ];
  writeFileSync(path.join(canvasDir, "project", "flows.ts"), `export const CANVASES = { bag: { title: "Bag", note: "n", frameScale: 0.5, viewport: { w: 1440, h: 900 }, flows: [{ id: "a", title: "A", screens: ${JSON.stringify(screens)}, edges: [] }] } };\n`);
  if (storageState) writeFileSync(path.join(canvasDir, "session.json"), JSON.stringify({ cookies: [], origins: [] }));
  /* With pictures the canvas is one the reviewer's page shows, so its own Open buttons can be pressed. */
  if (pictures) {
    const sample = path.join(HERE, "fixtures", "design-sample-current", "design-canvas", "shots", "sample", "welcome.webp");
    mkdirSync(path.join(canvasDir, "shots", "bag"), { recursive: true });
    const shots = screens.map((one) => {
      copyFileSync(sample, path.join(canvasDir, "shots", "bag", `${one.id}.webp`));
      return { screenId: one.id, url: `${appUrl}${one.route}`, file: `design-canvas/shots/bag/${one.id}.webp`, w: 1440, h: 900, bytes: 8628, capturedAt: "2026-09-23T12:00:00.000Z", claims: [{ claim: "the page drew", met: true }], stable: true, tries: 1, hash: "083602407b97a8ae" };
    });
    writeFileSync(path.join(canvasDir, "shots", "bag", "manifest.json"), JSON.stringify({ contract: "design-canvas/shots@1", capturedAt: "2026-09-23T12:00:00.000Z", viewport: { w: 1440, h: 900 }, shots }));
  }
  writeFileSync(path.join(canvasDir, "settings.json"), JSON.stringify({ appUrl, ...(storageState ? { storageState: "design-canvas/session.json" } : {}) }));
  const { canvasApp, listenAnyPort } = await import(pathToFileURL(path.join(HERE, "..", "server", "app.mjs")).href);
  const canvas = await canvasApp({ projectRoot: root });
  const { port, close } = await listenAnyPort(canvas.handle, canvas.upgrade);
  return { root, canvas, base: `http://localhost:${port}`, close: async () => (canvas.stop(), await close()) };
}

const openLink = (id, route = "/wizard") => `${route}?design-canvas-open=${encodeURIComponent(`bag~${id}`)}`;

test("through the canvas server: a press is answered before a slow app, the same request reaches the app once, and the page follows", { skip: NO_SKILL_DEPS, timeout: 60_000 }, async () => {
  const app = await startSlowApp({ delayMs: 1500 });
  const lab = await canvasFor(app.url);
  try {
    const at = `${lab.base}${openLink("packed")}`;
    const started = Date.now();
    const page = await lab.canvas.answer(new Request(at, { headers: { ...PRESS, host: new URL(lab.base).host } }));
    assert.ok(Date.now() - started < 500, `the progress page came after ${Date.now() - started} ms`);
    const html = await page.text();
    assert.match(html, /Opening Bag Packed/);
    const token = /const token = "([0-9a-f]{32})"/.exec(html)[1];
    let now = { phase: "app" };
    for (let tries = 0; tries < 10 && now.phase !== "ready"; tries += 1)
      now = await (await lab.canvas.answer(new Request(`${lab.base}${OPEN_PROGRESS_PATH}?token=${token}&seen=${now.phase}`))).json();
    assert.equal(now.phase, "ready");
    const handed = await lab.canvas.answer(new Request(at, { headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", "sec-fetch-site": "same-origin", cookie: `${PROGRESS_COOKIE}=${token}`, host: new URL(lab.base).host } }));
    const body = await handed.text();
    assert.match(body, /window\.__designCanvasOpen=/);
    assert.match(body, /"progress":\{/, "the page carries its card");
    assert.match(body, /pressing “Next”/);
    assert.equal(app.seen.filter((one) => one.url.startsWith("/wizard")).length, 1, "the app is asked once, by the press's own request");
    assert.equal(app.seen.at(-1).headers["sec-fetch-user"], "?1", "with the press's own headers");
    /* A tool's visit: straight to the app, no card. */
    const straight = await lab.canvas.answer(new Request(at, { headers: { ...PRESS, "sec-fetch-site": "none", host: new URL(lab.base).host } }));
    const plain = await straight.text();
    assert.match(plain, /window\.__designCanvasOpen=/);
    assert.doesNotMatch(plain, /"progress":/);
  } finally {
    await lab.close();
    await app.close();
  }
});

test("through the canvas server: the app not running, and a page sent to the sign-in, end on a plain sentence and what to do", { skip: NO_SKILL_DEPS, timeout: 60_000 }, async () => {
  const app = await startSlowApp();
  const lab = await canvasFor(app.url, { storageState: true });
  const host = new URL(lab.base).host;
  const follow = async (html) => {
    const token = /const token = "([0-9a-f]{32})"/.exec(html)[1];
    let now = { phase: "app" };
    for (let tries = 0; tries < 10 && !["ready", "failed"].includes(now.phase); tries += 1)
      now = await (await lab.canvas.answer(new Request(`${lab.base}${OPEN_PROGRESS_PATH}?token=${token}&seen=${now.phase}`))).json();
    return { token, now };
  };
  try {
    const locked = await follow(await (await lab.canvas.answer(new Request(`${lab.base}${openLink("locked", "/locked")}`, { headers: { ...PRESS, host } }))).text());
    assert.deepEqual(locked.now, { phase: "failed", why: WORDS.signedOut, action: "signin" });
    const shown = await lab.canvas.answer(new Request(`${lab.base}${openLink("locked", "/locked")}`, { headers: { cookie: `${PROGRESS_COOKIE}=${locked.token}`, host } }));
    assert.equal(shown.status, 307, "the person may still see the sign-in page");
    await app.close();
    const down = await follow(await (await lab.canvas.answer(new Request(`${lab.base}${openLink("plain")}`, { headers: { ...PRESS, host } }))).text());
    assert.deepEqual(down.now, { phase: "failed", why: WORDS.appDown, action: "retry" });
  } finally {
    await lab.close();
    await app.close().catch(() => {});
  }
});

/* ------------------------------------------------------------------ in a browser */

const project = process.env.CANVAS_TEST_PROJECT;
const chromium = (() => {
  try {
    return project ? createRequire(path.join(project, "package.json"))("playwright").chromium : null;
  } catch {
    return null;
  }
})();
const inBrowser = chromium && !NO_SKILL_DEPS ? { timeout: 120_000 } : { skip: "set CANVAS_TEST_PROJECT to a project that has playwright to run the browser tests" };

/** Presses an Open link from the canvas's own page, as the Open button does; resolves to the new tab and the press time. */
async function press(context, base, link) {
  const canvasPage = await context.newPage();
  await canvasPage.goto(`${base}/design-canvas/bag`, { waitUntil: "domcontentloaded" });
  await canvasPage.evaluate((href) => {
    const a = Object.assign(document.createElement("a"), { href, target: "_blank", rel: "noreferrer", id: "open-under-test", textContent: "Open" });
    a.style.cssText = "position:fixed;left:8px;top:8px;z-index:2147483647;background:#fff;padding:8px";
    document.body.append(a);
  }, link);
  const opened = context.waitForEvent("page");
  const at = Date.now();
  await canvasPage.click("#open-under-test");
  return { page: await opened, at };
}

/** What the new tab shows, every few milliseconds: the progress page's line, the card's line over the app, the replay. */
const watch = (page) =>
  page
    .evaluate(() => {
      const replay = window.__designCanvasReplay ?? null;
      return {
        progressPage: document.getElementById("line")?.textContent ?? null,
        title: document.getElementById("title")?.textContent ?? null,
        card: replay?.card ? { ...replay.card } : null,
        cardOnPage: Boolean(document.querySelector("design-canvas-progress")),
        handedOver: Boolean(replay?.handedOver),
        problem: replay?.problem ?? null,
        text: document.body?.innerText ?? "",
      };
    })
    .catch(() => null);

test("in a browser: the progress page shows at once over a slow app, its line follows the steps, and it ends on the app in its state at the Open's own address", inBrowser, async () => {
  const app = await startSlowApp({ delayMs: 3000 });
  const lab = await canvasFor(app.url);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const { page, at } = await press(context, lab.base, openLink("packed"));
    await page.waitForSelector("#title", { timeout: 5000 });
    const shownAfter = Date.now() - at;
    assert.ok(shownAfter < 2000, `the progress page showed after ${shownAfter} ms`);
    assert.equal(await page.textContent("#title"), "Opening Bag Packed");
    assert.equal(app.seen.filter((one) => one.url.startsWith("/wizard")).length, 1);
    const lines = [];
    let last = null;
    for (const until = Date.now() + 30_000; Date.now() < until; ) {
      const now = await watch(page);
      if (now) {
        const line = now.card?.shown ? `card: ${now.card.line}` : now.progressPage ? `page: ${now.progressPage}` : null;
        if (line && line !== lines.at(-1)) lines.push(line);
        last = now;
        if (now.handedOver && !now.cardOnPage) break;
      }
      await new Promise((done) => setTimeout(done, 20));
    }
    /* The card keeps every line it showed, since a step can pass faster than a look from outside. */
    for (const line of last.card?.lines ?? []) if (!lines.includes(`card: ${line}`)) lines.push(`card: ${line}`);
    assert.ok(lines.includes("page: Loading the page"), lines.join(" | "));
    assert.ok(lines.includes(`page: ${WORDS.slow}`), `a slow app is said to be slow: ${lines.join(" | ")}`);
    assert.ok(lines.includes("card: Step 1 of 2: pressing “Next”"), lines.join(" | "));
    assert.ok(lines.includes("card: Step 2 of 2: pressing “Finish”"), lines.join(" | "));
    assert.ok(lines.indexOf("card: Step 1 of 2: pressing “Next”") < lines.indexOf("card: Step 2 of 2: pressing “Finish”"));
    assert.equal(last.problem, null);
    assert.equal(last.cardOnPage, false, "the card is gone");
    assert.match(last.text, /All packed/);
    assert.equal(page.url(), `${lab.base}${openLink("packed")}`, "the address is the Open's own, as before");
    assert.equal(app.seen.filter((one) => one.url.startsWith("/wizard")).length, 1, "the app was asked for the page once");
    /* Back leaves the tab where it came from: the progress page left no entry of its own. */
    assert.equal(await page.evaluate(() => history.length), 1);
    await context.close();
  } finally {
    await browser.close();
    await lab.close();
    await app.close();
  }
});

test("in a browser: a step whose control is gone ends on a plain sentence, and the app not running on one with Try again that then opens", inBrowser, async () => {
  const app = await startSlowApp({ delayMs: 200 });
  const lab = await canvasFor(app.url);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const { page } = await press(context, lab.base, openLink("gone"));
    let now = null;
    for (const until = Date.now() + 30_000; Date.now() < until; ) {
      now = await watch(page);
      if (now?.card?.failed) break;
      await new Promise((done) => setTimeout(done, 50));
    }
    assert.equal(now?.card?.failed, true, JSON.stringify(now));
    assert.equal(now.card.line, `Step 1 of 1 could not be done: “Unpack” is not on the page. ${WORDS.stepChanged}`);
    assert.equal(now.cardOnPage, true, "the half-finished page stays under the sentence");
    /* The person can choose to see the page as it is: the card's one button, which has the focus. */
    await page.keyboard.press("Enter");
    for (let tries = 0; tries < 40 && (await watch(page))?.cardOnPage; tries += 1) await new Promise((done) => setTimeout(done, 50));
    assert.equal((await watch(page)).cardOnPage, false, "Show the Page takes the card away");
    await page.close();

    await app.close();
    const second = await press(context, lab.base, openLink("packed"));
    await second.page.waitForSelector("#act:not([hidden]), .actions:not([hidden])", { timeout: 15_000 });
    assert.equal(await second.page.textContent("#line"), WORDS.appDown);
    assert.equal(await second.page.textContent("#act"), "Try Again");
    /* The person starts the app again on its port, then presses Try again. */
    const again = await startSlowApp({ port: app.port });
    await second.page.click("#act");
    for (const until = Date.now() + 30_000; Date.now() < until; ) {
      const one = await watch(second.page);
      if (one?.handedOver && !one.cardOnPage && /All packed/.test(one.text)) break;
      await new Promise((done) => setTimeout(done, 50));
    }
    assert.match((await watch(second.page)).text, /All packed/);
    await again.close();
    await context.close();
  } finally {
    await browser.close();
    await lab.close();
    await app.close().catch(() => {});
  }
});

test("in a browser: a tool's visit to an Open address (the check's proof) gets the app's page straight, with no progress page or card", inBrowser, async () => {
  const app = await startSlowApp({ delayMs: 300 });
  const lab = await canvasFor(app.url);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const documents = [];
    page.on("response", (one) => one.request().resourceType() === "document" && documents.push(one.url()));
    await page.goto(`${lab.base}${openLink("packed")}`, { waitUntil: "domcontentloaded" });
    for (let tries = 0; tries < 200 && !(await watch(page))?.handedOver; tries += 1) await new Promise((done) => setTimeout(done, 50));
    const now = await watch(page);
    assert.equal(now.handedOver, true);
    assert.equal(now.card, null, "no card");
    assert.equal(now.cardOnPage, false);
    assert.equal(documents.length, 1, "one page load: the app's");
    assert.match(now.text, /All packed/);
  } finally {
    await browser.close();
    await lab.close();
    await app.close();
  }
});

const webkit = (() => {
  try {
    return project ? createRequire(path.join(project, "package.json"))("playwright").webkit : null;
  } catch {
    return null;
  }
})();

test("in Safari's engine, which sends no Sec-Fetch-User: the canvas's own Open button still gets the progress page in a new tab, then the app's page", inBrowser, async (t) => {
  const browser = await webkit?.launch().catch(() => null);
  if (!browser) return t.skip("no WebKit for Playwright in the test project");
  const app = await startSlowApp({ delayMs: 2000 });
  const lab = await canvasFor(app.url, { pictures: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const canvasPage = await context.newPage();
    await canvasPage.goto(`${lab.base}/design-canvas/bag`);
    const button = canvasPage.locator('[data-canvas-open][href*="bag~packed"]');
    await button.waitFor({ timeout: 20_000 });
    const opened = context.waitForEvent("page");
    await button.click();
    const page = await opened;
    await page.waitForSelector("#title", { timeout: 5000 });
    assert.equal(await page.textContent("#title"), "Opening Bag Packed");
    for (let tries = 0; tries < 600 && !((await watch(page))?.handedOver && !(await watch(page))?.cardOnPage); tries += 1) await new Promise((done) => setTimeout(done, 50));
    assert.match((await watch(page)).text, /All packed/);
    assert.equal(app.seen.filter((one) => one.url.startsWith("/wizard")).length, 1, "the app was asked for the page once");
    assert.ok(app.seen.every((one) => !/design-canvas-press/.test(one.headers.cookie ?? "")), "the press's mark never reaches the app");
    await context.close();
  } finally {
    await browser.close();
    await lab.close();
    await app.close();
  }
});
