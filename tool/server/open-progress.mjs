/**
 * design-canvas: a web Open shows the canvas's progress page at once, in the look of the device Open page (open-look.mjs), while
 * the canvas server gets the frame's page from the app, and the page then becomes the app's own in the same tab.
 *
 *   press      the person's press on Open (`progressAsked`) is answered at once with the progress page, and the same request
 *              goes on to the app in the background (`begin`), exactly as it would have gone without the page
 *   waiting    the page asks how it goes (`OPEN_PROGRESS_PATH`, a long poll) and says it in one plain line
 *   ready      the page marks its tab with its token (`PROGRESS_COOKIE`) and loads its own address again; that load is answered
 *              with the app's page already fetched (`handOff`), so the address in the bar is the Open's own, as before
 *   in page    the app's page carries the replay (open-replay.js), and with it the same card drawn over the page
 *              (`overlayData`) while the frame's presses run, step by step; the card is gone before the page is the person's
 *   failure    the app not answering, or sending the page to its sign-in, ends on one plain sentence and what to do, never on a
 *              half-finished page
 *
 * Only a person's press is answered so: a tool's visit (the check's own proof of Open) and a typed address go straight to the app.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { randomBytes } from "node:crypto";

import { ACTION_STYLES, FAIL_COLOR, FAIL_MARK, lookStyles, PAGE_MARK, SPINNER, THEME_SCRIPT } from "./open-look.mjs";

export const OPEN_PROGRESS_PATH = "/api/design-canvas/open-progress";
/** The cookie the progress page marks its tab's next load with: its token, for one minute at most. */
export const PROGRESS_COOKIE = "design-canvas-progress";
/** How long a finished Open's page waits for its tab to come for it, and how long one long poll waits for news. */
const KEEP_MS = 120_000;
const POLL_MS = 15_000;
/** When the app has not answered by then, the line says why it takes long. */
export const SLOW_MS = 2500;

/** The words the progress page and the card over the app say, in one place. */
export const WORDS = Object.freeze({
  loading: "Loading the page",
  slow: "The app is preparing this page, which takes longer the first time after a change",
  settle: "Waiting for the page to settle",
  failTitle: "This screen could not open",
  appDown: "The app is not running. Start it, then press Try Again",
  signedOut: "The app asked to sign in, so the saved sign-in has run out. Ask Claude to sign in again, then press Open again",
  noSignIn: "The app asked to sign in, and the canvas has no saved sign-in for it. Ask Claude to sign in once, then press Open again",
  serverGone: "The canvas server stopped answering. Ask Claude to start the canvas again, then press Open again",
  expired: "This Open waited too long and has expired. Press Open on the canvas again",
  noCookies: "This browser keeps cookies off for the canvas, so the page cannot be handed over. Allow cookies for this address, then press Open again",
  stepChanged: "The app may have changed since this screen was taken: ask Claude to take it again",
  tryAgain: "Try Again",
  showPage: "Show the Page",
  showSignIn: "Show Sign-In Page",
});

/**
 * The cookie the canvas's Open button leaves on a press (`markOpenPress` in core/types.ts): the frame it opens, for a few seconds.
 * It stands in for `Sec-Fetch-User`, which Safari never sends, so a press there is told apart from a typed address and a reload.
 */
export const PRESS_COOKIE = "design-canvas-press";
/** What the progress page's answer sets to take the mark back: one press, one progress page. */
const PRESS_CLEARED = `${PRESS_COOKIE}=; Path=/; Max-Age=0; SameSite=Strict`;
/** The frame an Open address names (`design-canvas-open`). */
const OPEN_PARAM = "design-canvas-open";

const cookiesOf = (request) => (request.headers.get("cookie") ?? "").split(/;\s*/).filter(Boolean);

/** Whether the request carries the Open button's mark for the very frame its address opens. */
function pressMarked(request) {
  const frame = new URL(request.url).searchParams.get(OPEN_PARAM);
  const mark = cookiesOf(request).find((one) => one.startsWith(`${PRESS_COOKIE}=`));
  if (!frame || !mark) return false;
  try {
    return decodeURIComponent(mark.slice(PRESS_COOKIE.length + 1)) === frame;
  } catch {
    return false;
  }
}

/**
 * Whether a request is a person's press on a frame's Open from the canvas's own page: a page load in a tab, from the canvas's own
 * address or its door's (same origin, or same site for a door on another port), started by a press (`Sec-Fetch-User`, or the
 * Open button's own mark where the browser sends no such header). A tool's visit, a typed or pasted address and a page's own
 * reload carry no press from the canvas, and go to the app as before.
 */
export function progressAsked(request) {
  const header = (name) => request.headers.get(name) ?? "";
  return (
    request.method === "GET" &&
    header("sec-fetch-mode") === "navigate" &&
    header("sec-fetch-dest") === "document" &&
    (header("sec-fetch-user") === "?1" || pressMarked(request)) &&
    ["same-origin", "same-site"].includes(header("sec-fetch-site"))
  );
}

/** The request without the Open button's mark: it is the canvas's own, and never goes on to the app. */
export function withoutPressMark(request) {
  const cookies = cookiesOf(request);
  const kept = cookies.filter((one) => !one.startsWith(`${PRESS_COOKIE}=`));
  if (kept.length === cookies.length) return request;
  const headers = new Headers(request.headers);
  if (kept.length > 0) headers.set("cookie", kept.join("; "));
  else headers.delete("cookie");
  return new Request(request, { headers, ...(["GET", "HEAD"].includes(request.method) ? {} : { duplex: "half" }) });
}

const escape = (text) => String(text).replace(/[&<>"']/g, (one) => `&#${one.charCodeAt(0)};`);

/** A control's name in quotes, cut short; a selector or a test id is no name a person reads. */
const named = (target) => {
  const one = String(target ?? "").replace(/\s+/g, " ").trim();
  if (!one || /^(?:css|tag)=/.test(one)) return null;
  return `“${one.length > 48 ? `${one.slice(0, 47)}…` : one}”`;
};

/** One step in a designer's words: what is being done, with the control's own label when the step names one. */
export function stepWords(step) {
  if (!step || typeof step !== "object") return "replaying a press";
  if ("click" in step) return named(step.click) ? `pressing ${named(step.click)}` : "pressing a control";
  if ("hover" in step) return named(step.hover) ? `pointing at ${named(step.hover)}` : "pointing at a control";
  if ("fill" in step) return named(step.fill) ? `typing in ${named(step.fill)}` : "typing in a field";
  if ("press" in step) return `pressing the ${String(step.press).split("+").join(" and ")} key`;
  if ("scroll" in step) return named(step.scroll) ? `scrolling to ${named(step.scroll)}` : "scrolling the page";
  if ("waitText" in step) return `waiting for ${named(step.waitText) ?? "the page"}`;
  if ("waitFor" in step) return named(step.waitFor) ? `waiting for ${named(step.waitFor)}` : "waiting for the page";
  if ("closeWelcome" in step) return "closing the welcome message";
  return "replaying a press";
}

/** The card: the page's square with its state badge, the title, the one line, and the action a failure offers. */
const card = (label) => `<main>
  <div class="app"><div class="plain">${PAGE_MARK}</div><span class="state" id="state">${SPINNER}</span></div>
  <h1 id="title">Opening ${escape(label)}</h1>
  <p id="line" role="status">${WORDS.loading}</p>
  <div class="actions" id="actions" hidden><button type="button" id="act"></button></div>
</main>`;

/**
 * What the replay is given to draw the same card over the app's page while the presses run: its styles (scoped to a shadow root,
 * so nothing of the app's reaches it and nothing of it reaches the app), its markup, each step's words, and the other lines.
 */
export function overlayData({ label, steps = [], loginRoute = null, signInPattern = null }) {
  const styles = `${lookStyles(".page", "main")}
${ACTION_STYLES}
  .page { position: absolute; inset: 0; min-height: 0; transition: opacity 120ms ease-out; }
  .page.leaving { opacity: 0; }`;
  return {
    styles,
    markup: card(label),
    steps: steps.map(stepWords),
    words: { settle: WORDS.settle, failTitle: WORDS.failTitle, stepChanged: WORDS.stepChanged, showPage: WORDS.showPage, signedOut: WORDS.signedOut },
    failColor: FAIL_COLOR,
    failMark: FAIL_MARK,
    signIn: signInPattern ? { pattern: signInPattern, route: loginRoute } : null,
  };
}

/** The progress page itself: it follows the Open on the canvas server and, once the app's page is in, loads it in its place. */
export function progressPage({ label, token }) {
  const json = (value) => JSON.stringify(value).replace(/</g, "\\u003c");
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Opening ${escape(label)}</title>
${THEME_SCRIPT}
<style>
${lookStyles()}
${ACTION_STYLES}
</style>
${card(label)}
<script>
  const token = ${json(token)}, words = ${json(WORDS)};
  const title = document.getElementById("title"), line = document.getElementById("line"), state = document.getElementById("state");
  const actions = document.getElementById("actions"), act = document.getElementById("act"), spinner = state.innerHTML;
  let phase = "", slow = null, action = null;
  const waiting = () => {
    clearTimeout(slow);
    slow = setTimeout(() => { if (phase === "app") line.textContent = words.slow; }, ${SLOW_MS});
  };
  const go = () => {
    document.cookie = ${json(PROGRESS_COOKIE)} + "=" + token + "; Path=/; Max-Age=60; SameSite=Strict";
    /* Without the mark the next load would be a new press: say so instead of opening this page again and again. */
    if (!("; " + document.cookie + ";").includes("; " + ${json(PROGRESS_COOKIE)} + "=" + token + ";")) return fail(words.noCookies);
    location.reload();
  };
  const fail = (why, then) => {
    clearTimeout(slow);
    state.style.background = ${json(FAIL_COLOR)};
    state.innerHTML = ${json(FAIL_MARK)};
    title.textContent = words.failTitle;
    line.textContent = why;
    action = then ?? null;
    act.textContent = action === "retry" ? words.tryAgain : action === "signin" ? words.showSignIn : action === "show" ? words.showPage : "";
    actions.hidden = !action;
    if (action) act.focus();
  };
  act.addEventListener("click", () => {
    if (action !== "retry") return go();
    actions.hidden = true;
    state.style.background = "";
    state.innerHTML = spinner;
    title.textContent = ${json(`Opening ${label}`)};
    line.textContent = words.loading;
    phase = "";
    fetch(${json(OPEN_PROGRESS_PATH)} + "?token=" + token + "&retry=1", { method: "POST" }).then(follow, () => fail(words.serverGone));
  });
  async function follow() {
    for (;;) {
      let now;
      try {
        now = await (await fetch(${json(OPEN_PROGRESS_PATH)} + "?token=" + token + "&seen=" + phase, { cache: "no-store" })).json();
      } catch {
        return fail(words.serverGone);
      }
      if (now.phase !== phase && now.phase === "app") waiting();
      phase = now.phase;
      if (phase === "ready") return go();
      if (phase === "failed") return fail(now.why, now.action);
      if (phase === "gone") return fail(words.expired);
    }
  }
  waiting();
  follow();
</script>`;
}

/** A Response's copy that can be handed over once, with one more Set-Cookie. */
function withCookie(response, cookie) {
  const headers = new Headers(response.headers);
  headers.append("set-cookie", cookie);
  const empty = [101, 204, 205, 304].includes(response.status);
  return new Response(empty ? null : response.body, { status: response.status, statusText: response.statusText, headers });
}

/**
 * The Opens in progress on one canvas server. `begin` answers a press with the progress page and starts `work(onPhase)`, which
 * resolves to the app's page as Open answers it today; `judge(response)` says when that answer is no page to show
 * (`{ why, action }`), else null. `handOff` gives that page to the tab's next load, and `answer` serves the progress page's poll.
 */
export function createOpenProgress() {
  const open = new Map();
  const notify = (entry) => {
    for (const wake of entry.waiters) wake();
    entry.waiters.clear();
  };
  const sweep = () => {
    const now = Date.now();
    for (const [token, entry] of open)
      if (now - entry.at > KEEP_MS) {
        entry.response?.body?.cancel().catch(() => {});
        open.delete(token);
        notify(entry);
      }
  };
  const run = (entry) => {
    entry.phase = "app";
    entry.why = null;
    entry.action = null;
    entry.response = null;
    entry.at = Date.now();
    entry.round += 1;
    const round = entry.round;
    notify(entry);
    Promise.resolve()
      .then(() =>
        entry.work((phase) => {
          if (entry.round !== round) return;
          entry.phase = phase;
          notify(entry);
        }),
      )
      .then(
        (response) => {
          if (entry.round !== round) return;
          const failure = entry.judge(response);
          entry.response = response;
          entry.at = Date.now();
          Object.assign(entry, failure ? { phase: "failed", why: failure.why, action: failure.action ?? null } : { phase: "ready" });
          notify(entry);
        },
        (error) => {
          if (entry.round !== round) return;
          Object.assign(entry, { phase: "failed", why: `The canvas server could not open this screen (${String(error?.message ?? error).split("\n")[0]})`, action: "retry", at: Date.now() });
          notify(entry);
        },
      );
  };

  /** The progress page for a press, with the work started behind it. */
  function begin(request, { label, work, judge = () => null }) {
    sweep();
    const token = randomBytes(16).toString("hex");
    const entry = { url: request.url, label, work, judge, waiters: new Set(), round: 0, phase: "app", at: Date.now() };
    open.set(token, entry);
    run(entry);
    return new Response(progressPage({ label, token }), {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy": "frame-ancestors 'none'",
        "x-frame-options": "DENY",
        "set-cookie": PRESS_CLEARED,
      },
    });
  }

  /** The app's page fetched for a progress page, given to that tab's next load of the same address; null for any other load. */
  function handOff(request) {
    if (request.method !== "GET") return null;
    const cookie = (request.headers.get("cookie") ?? "").split(/;\s*/).find((one) => one.startsWith(`${PROGRESS_COOKIE}=`));
    if (!cookie) return null;
    const token = cookie.slice(PROGRESS_COOKIE.length + 1);
    const entry = open.get(token);
    if (!entry || entry.url !== request.url || !entry.response) return null;
    open.delete(token);
    notify(entry);
    return withCookie(entry.response, `${PROGRESS_COOKIE}=; Path=/; Max-Age=0; SameSite=Strict`);
  }

  /** The progress page's poll (GET, `?token=&seen=`), and its Try again (POST, `?token=&retry=1`). */
  async function answer(request) {
    const url = new URL(request.url);
    const entry = open.get(url.searchParams.get("token") ?? "");
    const said = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
    if (request.method === "POST") {
      /* Asked by the progress page only: another page's request carries its own origin. */
      if (request.headers.get("origin") !== url.origin) return said({ ok: false }, 403);
      if (!entry) return said({ ok: false, phase: "gone" }, 404);
      if (entry.phase === "failed") run(entry);
      return said({ ok: true });
    }
    if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: { allow: "GET, POST" } });
    if (!entry) return said({ phase: "gone" });
    const seen = url.searchParams.get("seen") ?? "";
    if (entry.phase === seen) {
      await new Promise((done) => {
        const timer = setTimeout(done, POLL_MS);
        entry.waiters.add(() => {
          clearTimeout(timer);
          done();
        });
      });
    }
    if (!open.has(url.searchParams.get("token"))) return said({ phase: entry.response ? "ready" : "gone" });
    return said({ phase: entry.phase, ...(entry.phase === "failed" ? { why: entry.why, action: entry.action } : {}) });
  }

  return { begin, handOff, answer, size: () => open.size };
}
