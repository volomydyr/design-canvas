#!/usr/bin/env node
/**
 * design-canvas — sign in to the project's app once, in a browser window the person sees, and save the session every capture
 * signs in with.
 *
 *   node <skill>/tool/sign-in.mjs [--url <address>] [--file <path>] [--keep] [--minutes <n>] [--project <root>]
 *
 * The agent runs it; the person signs in. It opens one visible window on the app's address (`--url`, else `appUrl` in
 * settings.json), with the skill's own Playwright and the browser the capture uses (`browserChannel` in settings.json, else the
 * skill's Chromium), so the saved session is one that browser accepts. The person signs in and closes the window; the session is
 * saved as the window closes, and one line says where.
 *
 * It needs no terminal: nothing is asked on the command line, so an agent can start it from a shell with no TTY, in the background,
 * and read its last line. Its first line, before anything runs, says the longest it can take (`longestLine`): the caps below added
 * up, a first download of the window's browser included, so the caller sets a timeout that never cuts the window short. How it
 * knows the person is done, and how it always ends:
 *
 *   - the window is closed (every tab of it), or the browser is quit: the session saved last is the one kept;
 *   - nobody closes it within `--minutes` (10 by default), counted from when the window appears, not from the command's start: the
 *     window is closed for the person and what it holds is kept;
 *   - the tool is stopped (a signal, such as a caller's timeout): the browser goes with it, what was saved before stays, and one
 *     line says it was stopped from outside, so it is never taken for the window's own limit. Killed outright, the browser goes
 *     too (the watchdog in browser-lifecycle.mjs).
 *
 * The session is saved while the window is open, each time it changes (cookies, and the localStorage of the pages open in the
 * window), so a window closed in any way leaves the last state behind. It is written to a file beside the target and renamed over
 * it, readable by this user only. An empty session (nothing set yet) never replaces a file.
 *
 * Where it is saved: `--file`, else `storageState` in settings.json, else design-canvas/auth-state.json, a relative path read from
 * the project root. When settings.json names no `storageState`, the saved file is named there, so every capture reads it.
 * `--keep` starts from the session the file holds and keeps it: a second app's login (`apps` in settings.json) is saved beside the
 * project's own, and a popup dismissed once in the window stays dismissed in the capture.
 *
 * The session is never read back, printed or logged: lines name the file only, and a browser error is cut to its first line with
 * every session value scrubbed (`safeLine`).
 *
 * The last line says which of three things happened: signed in, the person closed the window, or the time limit ran out (or that
 * it was stopped from outside). Exit 0: a session was saved and the window did not close on a sign-in page. Exit 1: nothing was
 * saved, or the window closed on a sign-in page, so the session is not signed in. Exit 2: it could not start. A signal: 128 + its
 * number.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync, writeSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { closeBrowser, launchTracked } from "./browser-lifecycle.mjs";
import { die, onSignInRoute, safeLine, SETUP_EXIT } from "./browser-guards.mjs";
import { projectFrom } from "./project-root.mjs";
import { loadSettings, requireAppUrl } from "./project-settings.mjs";

const WHO = "sign-in";
/** The file a session is saved in when nothing names one: the path the installer keeps out of git. */
export const DEFAULT_SESSION = "design-canvas/auth-state.json";
/** How long the window may stay open before it is closed for the person. */
export const DEFAULT_MINUTES = 10;
/**
 * The caps the tool holds itself to, which add up to the longest it can take (`longestMs`). `downloadMs` is the cap on the
 * window's browser download (`BROWSER_INSTALL_MS` in scripts/seams.mjs, held equal by the tests); `launchMs` the browser's start;
 * `closeMs` the last save and the close after the window ends. The window's own limit is `--minutes`.
 */
export const SIGN_IN_CAPS = { downloadMs: 15 * 60_000, launchMs: 60_000, closeMs: 30_000 };

/** The longest the command can take with a window limit of `minutes`, a first download included, in milliseconds. */
export const longestMs = (minutes) => SIGN_IN_CAPS.downloadMs + SIGN_IN_CAPS.launchMs + minutes * 60_000 + SIGN_IN_CAPS.closeMs;

/** A window limit in words: "10 minutes", "3 seconds". */
const limitWords = (ms) => (ms >= 60_000 ? `${Number((ms / 60_000).toFixed(1))} minutes` : `${Math.round(ms / 1000)} seconds`);

/** The first line: the longest the command can take, and the timeout a caller gives it. */
export function longestLine(minutes) {
  const total = Math.ceil(longestMs(minutes) / 60_000);
  return (
    `${WHO}: this command takes at most ${total} minutes: up to ${SIGN_IN_CAPS.downloadMs / 60_000} minutes to download the window's ` +
    `browser the first time, then the window stays open up to ${limitWords(minutes * 60_000)} from when it appears. Run it in the ` +
    `background with a timeout of at least ${total} minutes (${(total * 60_000).toLocaleString("en-US")} ms)`
  );
}
/** How often the open window's session is read while the person signs in. */
const POLL_MS = 1000;

/** A session file's contents as Playwright reads it, or null when it is missing or not one. Read only to start from (`--keep`). */
function readSession(file) {
  try {
    const state = JSON.parse(readFileSync(file, "utf8"));
    return state && typeof state === "object" && Array.isArray(state.cookies) ? state : null;
  } catch {
    return null;
  }
}

/** Write the session beside the file and rename it over the file, readable by this user only. */
function writeSession(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  const part = `${file}.${process.pid}.part`;
  try {
    writeFileSync(part, text, { mode: 0o600 });
    renameSync(part, file);
  } finally {
    rmSync(part, { force: true });
  }
}

const webOrigin = (url) => {
  try {
    const parsed = new URL(url);
    return /^https?:$/.test(parsed.protocol) ? parsed.origin : null;
  } catch {
    return null;
  }
};

/**
 * Open the window, wait for the person, save the session. Returns `{ saved, kept, how, last, signInPage, limit, shownAt, endedAt }`:
 * `saved` whether a session was written, `kept` whether a session the file held (`keep`) was left as it was, `how` what ended it ("closed", "quit", "time"), `last` the last address an open page of
 * the app showed, `signInPage` whether that address is a sign-in route, `shownAt` and `endedAt` when the window appeared and ended.
 *
 * The limit counts from when the window appears (`onShown(when)` is called then), so neither a slow browser start nor a slow first
 * page takes time from the person, and a page still loading does not keep the window open past it. `progress` is kept up to date
 * (`shownAt`, `saved`) for a line said when the tool is stopped from outside.
 *
 * `headless` and `onPage` are for the skill's tests, which play the person: `onPage(page)` is called with the first page once it
 * has opened on the address.
 */
export async function signIn({ chromium, url, file, keep = false, channel, loginRoute, limitMs = DEFAULT_MINUTES * 60_000, headless = false, onPage = null, onShown = null, progress = {} }) {
  const start = keep ? readSession(file) : null;
  /* The localStorage of every origin seen, as last read: an origin whose page has closed keeps what it held. */
  const storage = new Map((start?.origins ?? []).filter((one) => one?.origin && Array.isArray(one.localStorage)).map((one) => [one.origin, one.localStorage]));
  let written = keep && existsSync(file) ? readFileSync(file, "utf8") : null;
  let saved = false;
  let last = url;

  const browser = await launchTracked(chromium, { headless, timeout: SIGN_IN_CAPS.launchMs, ...(channel ? { channel } : {}) }, { who: WHO });
  /* The browser's own window size, so the page looks as it does in the person's browser. */
  const context = await browser.newContext({ viewport: null, ...(start ? { storageState: start } : {}) });

  const save = (cookies) => {
    const origins = [...storage].filter(([, items]) => items.length > 0).map(([origin, localStorage]) => ({ origin, localStorage }));
    if (cookies.length === 0 && origins.length === 0) return;
    const text = `${JSON.stringify({ cookies, origins }, null, 2)}\n`;
    if (text === written) return;
    writeSession(file, text);
    written = text;
    saved = true;
    progress.saved = true;
  };
  /* Read the open pages and the cookies, then save. A page in the middle of loading answers nothing this time, and the next read
     catches it. */
  let reading = null;
  const read = () => {
    if (reading) return reading;
    reading = (async () => {
      for (const page of context.pages()) {
        const origin = webOrigin(page.url());
        if (!origin) continue;
        try {
          const items = await page.evaluate(() => Object.keys(localStorage).map((name) => ({ name, value: localStorage.getItem(name) ?? "" })));
          storage.set(origin, items);
        } catch {
          /* Navigating, closed, or a page that refuses storage. */
        }
      }
      const cookies = await context.cookies().catch(() => null);
      if (cookies) save(cookies);
    })().finally(() => {
      reading = null;
    });
    return reading;
  };

  let finish;
  const done = new Promise((resolve) => (finish = resolve));
  let open = 0;
  const watch = (page) => {
    open += 1;
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame() && webOrigin(frame.url())) last = frame.url();
    });
    page.on("load", () => void read().catch(() => undefined));
    page.on("close", () => {
      open -= 1;
      if (open === 0) finish("closed");
    });
  };
  context.on("page", watch);
  browser.on("disconnected", () => finish("quit"));

  const first = await context.newPage();
  /* The window is on the screen now: its limit starts here. */
  const shownAt = Date.now();
  progress.shownAt = shownAt;
  const timer = setTimeout(() => finish("time"), limitMs);
  if (onShown) onShown(shownAt);
  const going = first.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 }).then(
    () => true,
    (error) => {
      /* A page that did not load is still a window the person can use: the app may be slow, or redirect through another host. */
      if (!/closed|Target page|has been closed/i.test(String(error?.message)))
        console.log(`${WHO}: ${url} did not finish loading (${safeLine(error, file)}); the window stays open`);
      return true;
    },
  );
  /* The window may end while its first page is still loading. */
  if ((await Promise.race([going, done.then(() => false)])) && onPage) Promise.resolve(onPage(first)).catch(() => undefined);

  const poll = setInterval(() => void read().catch(() => undefined), POLL_MS);
  const how = await done;
  const endedAt = Date.now();
  clearInterval(poll);
  clearTimeout(timer);
  if (how === "time") await read();
  else if (how === "closed") {
    /* The pages are gone, the context is not: its cookies are the newest there are. */
    await reading;
    const cookies = await context.cookies().catch(() => null);
    if (cookies) save(cookies);
  }
  await closeBrowser(browser);
  return { saved, kept: !saved && Boolean(start), how, last, signInPage: onSignInRoute(last, loginRoute), limit: limitWords(limitMs), shownAt, endedAt };
}

/** Name the saved file in settings.json when it names none, so every capture reads it. True when it was written. */
export function nameInSettings(canvasDir, relative) {
  const at = path.join(canvasDir, "settings.json");
  if (!existsSync(at)) return false;
  let settings;
  try {
    settings = JSON.parse(readFileSync(at, "utf8"));
  } catch {
    return false;
  }
  if (!settings || typeof settings !== "object" || Array.isArray(settings) || settings.storageState) return false;
  writeFileSync(at, `${JSON.stringify({ ...settings, storageState: relative }, null, 2)}\n`, "utf8");
  return true;
}

/**
 * The one closing line, and the exit code that goes with it. It opens with which of the three things happened: signed in, the
 * person closed the window (or its browser was quit), or the time limit ran out.
 */
export function closingLine({ saved, kept = false, how, last, signInPage, limit }, { shown, named = false, unnamed = false }) {
  const ended =
    how === "time"
      ? `the time limit ran out: nobody closed the window within ${limit} of it appearing, so it was closed for the person. `
      : how === "quit"
        ? "the window's browser was quit (by the person, or it stopped on its own)"
        : "the person closed the window";
  const again = "Run this again, sign in, and close the window once the app shows you signed in";
  const lead = (rest) => (how === "time" ? `${WHO}: ${ended}${rest[0].toUpperCase()}${rest.slice(1)}` : `${WHO}: ${ended}${rest}`);
  /* After "the person closed the window" a clause follows on; after the time limit, a new sentence starts. */
  if (kept)
    return { code: 1, line: lead(`${how === "time" ? "nothing" : ", and nothing"} in the session changed, so ${shown} holds what it held before. ${again}`) };
  if (!saved) return { code: 1, line: lead(`${how === "time" ? "nothing was saved" : " before signing in: nothing was saved"}. ${again}`) };
  if (signInPage) {
    let route = last;
    try {
      route = new URL(last).pathname;
    } catch {
      route = last;
    }
    return {
      code: 1,
      line: lead(`${how === "time" ? "it was" : ""} on the sign-in page (${route}), so the session saved in ${shown} is not signed in. Run this again and close the window once the app shows you signed in`),
    };
  }
  const where = unnamed
    ? `${shown}. Name it in design-canvas/settings.json as "storageState": ${JSON.stringify(shown)}, and every capture signs in with it`
    : `${shown}${named ? ", and design-canvas/settings.json now names it" : ""}. Every capture signs in with it from now on`;
  if (how === "time") return { code: 0, line: lead(`the session it held is saved in ${where}`) };
  return { code: 0, line: `${WHO}: signed in. ${ended[0].toUpperCase()}${ended.slice(1)}, and the session is saved in ${where}` };
}

/** The signals a caller stops the tool with, by the exit code they leave (128 + the signal's number). */
const STOPPED_BY = { 129: "SIGHUP", 130: "SIGINT", 143: "SIGTERM" };

/**
 * The line said when the tool is stopped from outside, so the caller never takes it for the window's own limit or for the person
 * closing it: when it happened, that the window is closed, and what was saved.
 */
export function stoppedLine({ signal, shownAt = null, at = Date.now(), minutes, saved = false, shown }) {
  const when =
    shownAt === null
      ? "before the window appeared"
      : (() => {
          const seconds = Math.round((at - shownAt) / 1000);
          const open = seconds < 120 ? `${seconds} second${seconds === 1 ? "" : "s"}` : `${Number((seconds / 60).toFixed(1))} minutes`;
          const limit = minutes * 60 >= 60 ? `${Number(minutes.toFixed(1))}-minute` : `${Math.round(minutes * 60)}-second`;
          return `${open} after the window appeared, before its ${limit} limit: the window is closed`;
        })();
  return (
    `${WHO}: stopped from outside (${signal}) ${when}. ${saved ? `The session saved before the stop is in ${shown}.` : "Nothing was saved."} ` +
    `${shownAt === null ? "Run" : "The person did not close it and its time limit had not run out: run"} it again in the background ` +
    `with a timeout of at least ${Math.ceil(longestMs(minutes) / 60_000)} minutes`
  );
}

/* ------------------------------------------------------------------ the command */

const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();
if (isMain) await main();

/**
 * The browser a visible window opens in, put in place before the window opens: a window a person sees needs the full Chromium, and
 * the skill's install puts only the capture's headless shell in place, so the full one is fetched the first time a window opens on
 * it, after one line saying so (`ensureSkillBrowser` in scripts/seams.mjs). Nothing is fetched for a headless run, which the shell
 * serves, or for a named channel, a browser the machine already has. Returns `{ ran }`, or `{ error }` with the line to stop on.
 * `skill`, `run` and `env` are for the tests.
 */
export async function windowBrowser({ headless = false, channel = null, skill = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), say = (line) => writeSync(1, `${line}\n`), run, env } = {}) {
  if (headless || channel) return { ran: false };
  const { ensureSkillBrowser, skillBrowserCommand } = await import("../scripts/seams.mjs");
  const got = ensureSkillBrowser(skill, { kind: "window", say, ...(run ? { run } : {}), ...(env ? { env } : {}) });
  if (got.error) return { error: `the sign-in window's browser could not be installed (${got.error}): run ${skillBrowserCommand(skill, "window")}, then this again` };
  return { ran: got.ran };
}

async function main() {
  const argv = process.argv.slice(2);
  const KNOWN = new Set(["--url", "--file", "--keep", "--minutes", "--project"]);
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at].split("=")[0];
    if (!KNOWN.has(arg)) die(WHO, `unknown argument "${argv[at]}". Usage: node <skill>/tool/sign-in.mjs [--url <address>] [--file <path>] [--keep] [--minutes <n>]`);
    if (arg !== "--keep" && !argv[at].includes("=")) at += 1;
  }
  const flag = (name) => {
    const inline = argv.find((one) => one.startsWith(`--${name}=`));
    if (inline) return inline.slice(name.length + 3);
    const at = argv.indexOf(`--${name}`);
    return at === -1 ? undefined : argv[at + 1];
  };
  const minutes = flag("minutes") === undefined ? DEFAULT_MINUTES : Number(flag("minutes"));
  if (!(minutes > 0)) die(WHO, `--minutes takes a number of minutes above 0, got "${flag("minutes")}"`);
  /* A system the skill does not run on is refused first, in its one line. */
  const catchUp = await import("../scripts/catch-up.mjs");
  catchUp.refuseUnsupported(WHO);
  /* Said before anything else runs, so the caller's timeout can be set from it; written at once, since a download blocks what
     follows. */
  writeSync(1, `${longestLine(minutes)}\n`);
  /* What the line said when the tool is stopped from outside needs, kept up to date by the window. */
  const progress = { shownAt: null, saved: false };
  let told = false;
  let shownFile = null;
  process.on("exit", (code) => {
    if (told || !STOPPED_BY[code]) return;
    try {
      writeSync(1, `${stoppedLine({ signal: STOPPED_BY[code], shownAt: progress.shownAt, minutes, saved: progress.saved, shown: shownFile })}\n`);
    } catch {
      /* Nobody is reading any more. */
    }
  });
  /* The line above is a promise: past it the tool ends itself, whatever is still waiting, and the exit closes the browser. */
  setTimeout(() => {
    told = true;
    writeSync(1, `${WHO}: stopped at its own ceiling of ${Math.ceil(longestMs(minutes) / 60_000)} minutes; the window is closed. ${progress.saved ? `The session saved before it is in ${shownFile}` : "Nothing was saved"}\n`);
    process.exit(1);
  }, longestMs(minutes)).unref();
  const { root, canvasDir } = projectFrom();
  await catchUp.startOfRun({ who: WHO, root });
  const settings = loadSettings(canvasDir, WHO);
  const url = flag("url") ?? requireAppUrl(settings, WHO);
  if (!webOrigin(url)) die(WHO, `"${url}" is not a web address: give the app's address, like http://localhost:3000`);
  const given = flag("file");
  const file = given ? path.resolve(root, given) : settings.storageState ?? path.join(root, DEFAULT_SESSION);
  const shown = path.relative(root, file).startsWith("..") ? file : path.relative(root, file);

  let chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch (error) {
    die(WHO, `the skill's Playwright could not load (${safeLine(error)}): run the skill's install check, scripts/check-install.mjs`);
  }
  const headless = process.env.DESIGN_CANVAS_SIGN_IN_HEADLESS === "1";
  shownFile = shown;
  const browser = await windowBrowser({ headless, channel: settings.browserChannel ?? null });
  if (browser.error) die(WHO, browser.error, SETUP_EXIT);
  /* Said once the window is on the screen, with the time its limit ends. */
  const onShown = (when) => {
    const closes = new Date(when + minutes * 60_000).toLocaleTimeString("en-US", { hourCycle: "h23", hour: "2-digit", minute: "2-digit", ...(minutes < 1 ? { second: "2-digit" } : {}) });
    writeSync(
      1,
      `${WHO}: a browser window is open on ${url}. Sign in there, then close the window: the session is saved as it closes. ` +
        `If nobody closes it, it closes itself at ${closes}, ${limitWords(minutes * 60_000)} after it appeared\n`,
    );
  };
  let result;
  try {
    result = await signIn({
      chromium,
      url,
      file,
      keep: argv.includes("--keep"),
      channel: settings.browserChannel ?? undefined,
      loginRoute: settings.loginRoute ?? undefined,
      limitMs: minutes * 60_000,
      /* The skill's tests play the person in a browser no one sees. */
      headless,
      onShown,
      progress,
    });
  } catch (error) {
    die(WHO, `the sign-in window could not open${settings.browserChannel ? ` on channel "${settings.browserChannel}"` : ""}: ${safeLine(error, file)}`, SETUP_EXIT);
  }
  /* Only a file the settings do not name already, at the path every capture would read, is named there. */
  const named = result.saved && !settings.storageState && !given ? nameInSettings(canvasDir, DEFAULT_SESSION) : false;
  const { code, line } = closingLine(result, { shown, named, unnamed: !settings.storageState && !named });
  told = true;
  writeSync(1, `${line}\n`);
  process.exit(code);
}
