/**
 * Other hosts: during explore, capture, the check and Open, a read from another host (GET, HEAD or OPTIONS over http or https: a
 * chart's data, an exchange rate) is sent, so a first run shows the content a person sees. Anything else to a host that is not
 * the app's own, another app in settings.json or this machine (a POST or other write, a beacon, a socket) is answered by the
 * canvas and never sent (`readVerdict` in network.mjs, routed by `guardWrites` in browser-guards.mjs). A frame's or the canvas's
 * network rule answers either first when one matches; a refused request fails, and the page shows its own offline or failed
 * state. `allowReads` in settings.json names hosts the pages may also send other requests to (an app whose backend lives
 * elsewhere). Pictures, fonts, scripts and styles from other hosts keep loading.
 *
 * Why reads pass: a finance app's chart and exchange rate come from outside services, and a canvas that refused them showed
 * them empty on its first run. Why the rest stays refused: nothing a capture does may write to a third party.
 *
 *   - the verdict, without a browser: methods, types, loopback, the app's host, other apps, allowReads, schemes
 *   - the setting: allowReads is read, validated, and fed to the verdict with appUrl and apps
 *   - in a real browser (CANVAS_TEST_PROJECT names a project that has playwright): a page modeled on that app's rate code, whose
 *     press fetches a rate from a bank host and falls back to a CDN host, which opens a socket to a third host and posts to the bank
 */
import assert from "node:assert/strict";
import dns from "node:dns";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { openContext } from "../browser-guards.mjs";
import * as network from "../network.mjs";
import { loadSettings } from "../project-settings.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const needsProject = (name, run) =>
  PROJECT ? test(name, { timeout: 120_000 }, run) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright to run this test" }, run);

const { applyNetwork, mergeNetwork, parseNetwork } = network;
/* Read through the module so the browser tests also run against a tool that predates the setting: their failure then shows what
   leaves the machine, not a missing name. */
const allowReads = (lists) => network.allowReads?.(lists);
const readVerdict = (...args) => network.readVerdict(...args);

/* The tool fetches a page's files from other hosts itself (`servePart` in outside-reads.mjs): it resolves the test hosts in this
   process as the browser does by its host rules, so a network whose resolver answers unknown names with an address of its own
   does not stand in for them. */
const lookup = dns.promises.lookup;
dns.promises.lookup = (host, options) => {
  if (!/\.example\.test$/i.test(host)) return lookup.call(dns.promises, host, options);
  const one = { address: "127.0.0.1", family: 4 };
  return Promise.resolve(options?.all ? (options.family === 6 ? [] : [one]) : one);
};

const request = (url, type = "fetch", method = "GET") => ({ url: () => url, resourceType: () => type, method: () => method });

/** A scratch project whose settings.json says `settings`, read the way every tool reads it. */
async function withSettings(settings, run) {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-offline-reads-"));
  try {
    mkdirSync(path.join(dir, "design-canvas"));
    writeFileSync(path.join(dir, "design-canvas", "settings.json"), JSON.stringify(settings));
    return await run(loadSettings(path.join(dir, "design-canvas"), "test"));
  } finally {
    allowReads({});
    rmSync(dir, { recursive: true, force: true });
  }
}

/* ------------------------------------------------------------------ the verdict */

test("readVerdict: a read from another host passes; a write, a beacon or a socket to it is refused", () => {
  allowReads({});
  const origins = ["https://app.example.test"];
  for (const type of ["fetch", "xhr", "eventsource", "other", "manifest"])
    for (const method of ["GET", "HEAD", "OPTIONS", "get"])
      assert.deepEqual(readVerdict(request("https://api.monobank.ua/bank/currency", type, method), { origins }), { refuse: false }, `${type} ${method}`);
  for (const type of ["fetch", "xhr", "other", "ping"])
    for (const method of ["POST", "PUT", "PATCH", "DELETE"])
      assert.equal(readVerdict(request("https://api.monobank.ua/bank/currency", type, method), { origins }).refuse, true, `${type} ${method}`);
  assert.equal(readVerdict(request("wss://live.example.test/ticks", "websocket"), { origins }).refuse, true, "a socket can send as well as read");
  assert.equal(readVerdict({ url: () => "https://api.monobank.ua/x", resourceType: () => "fetch" }, { origins }).refuse, true, "no method given: judged as before");
  for (const type of ["document", "script", "stylesheet", "image", "font", "media"])
    assert.deepEqual(readVerdict(request("https://cdn.jsdelivr.net/npm/x/lib.js", type, "POST"), { origins }), { refuse: false }, type);
  assert.deepEqual(readVerdict(request("https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json", "fetch", "POST"), { origins }), {
    refuse: true,
    host: "cdn.jsdelivr.net",
    label: "POST cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json",
  });
});

test("readVerdict: the app's own host, this machine and addresses that are not on the web pass", () => {
  allowReads({});
  const origins = ["https://app.example.test"];
  assert.equal(readVerdict(request("https://app.example.test/api/rates"), { origins }).refuse, false);
  assert.equal(readVerdict(request("http://app.example.test:8080/api/rates"), { origins }).refuse, false, "the app's host on another port");
  assert.equal(readVerdict(request("wss://app.example.test/live", "websocket"), { origins }).refuse, false);
  for (const url of ["http://localhost:4000/x", "http://127.0.0.1:9/x", "http://[::1]:3000/x", "http://api.localhost:3000/x", "http://0.0.0.0:3000/x"])
    assert.equal(readVerdict(request(url), { origins }).refuse, false, url);
  for (const url of ["data:application/json,{}", "blob:https://app.example.test/1", "chrome-extension://abc/x.json", "not a url"])
    assert.equal(readVerdict(request(url), { origins }).refuse, false, url);
  assert.equal(readVerdict(request("https://app.example.test/api/save", "fetch", "POST"), { origins }).refuse, false, "the app's own host takes any request");
  assert.equal(readVerdict(request("https://api.app.example.test/v1/rates", "fetch", "POST"), { origins }).refuse, true, "a sibling host is another host");
  assert.equal(readVerdict(request("https://api.monobank.ua/bank/currency", "fetch", "POST"), {}).refuse, true, "with no known app, every other host");
});

test("allowReads in settings.json lets the pages send more than reads to named hosts, beside appUrl and the other apps", async () => {
  await withSettings({ appUrl: "https://app.example.test", apps: { original: "https://old.example.test" }, allowReads: ["api.staging.example.test", "rates.example.test:8443"] }, (settings) => {
    assert.deepEqual(settings.allowReads, ["api.staging.example.test", "rates.example.test:8443"]);
    const post = (url) => request(url, "fetch", "POST");
    assert.equal(readVerdict(post("https://app.example.test/api")).refuse, false, "appUrl from the settings");
    assert.equal(readVerdict(post("https://old.example.test/api")).refuse, false, "another app from the settings");
    assert.equal(readVerdict(post("https://api.staging.example.test/v1/rates")).refuse, false, "a named host, any port");
    assert.equal(readVerdict(request("wss://api.staging.example.test/live", "websocket")).refuse, false, "a named host's socket");
    assert.equal(readVerdict(post("https://rates.example.test:8443/usd")).refuse, false, "a named host and port");
    assert.equal(readVerdict(post("https://rates.example.test/usd")).refuse, true, "the same host on another port");
    assert.equal(readVerdict(post("https://api.monobank.ua/bank/currency")).refuse, true);
  });
  await withSettings({ appUrl: "http://localhost:3000" }, (settings) => {
    assert.equal(settings.allowReads, undefined, "a file without it reads as before");
    assert.equal(readVerdict(request("https://api.staging.example.test/v1/rates", "fetch", "POST")).refuse, true, "the list goes with the file");
  });
});

test("allowReads takes host names, and refuses an address part or a scheme with the fix", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-offline-reads-bad-"));
  const canvas = path.join(dir, "design-canvas");
  mkdirSync(canvas);
  const exits = [];
  const realExit = process.exit;
  const realError = console.error;
  const lines = [];
  process.exit = (code) => {
    exits.push(code);
    throw new Error("exit");
  };
  console.error = (line) => lines.push(String(line));
  try {
    for (const value of [["/api/rates"], ["https://api.example.test"], ["api.example.test/v1"], [""], "api.example.test"]) {
      writeFileSync(path.join(canvas, "settings.json"), JSON.stringify({ allowReads: value }));
      assert.throws(() => loadSettings(canvas, "test"), /exit/, JSON.stringify(value));
    }
    assert.ok(lines.every((line) => /allowReads/.test(line)), lines.join("\n"));
    assert.match(lines[1], /"api\.example\.test"/, "a scheme names the host to write instead");
  } finally {
    process.exit = realExit;
    console.error = realError;
    allowReads({});
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ a real browser */

/**
 * The rate code of the app the problem was found in, cut down: the saved rate shows; "Update now" asks a bank, then a CDN, and
 * says it could not get a rate when both fail, keeping the saved one. A picture and a script from the CDN host load with the page,
 * and a socket to a third host opens.
 */
const PAGE = (outside) => `<!doctype html><html><body>
<p id="rate">Now 41.62 ₴ per $, from your budget file.</p>
<p id="status"></p>
<p id="lib">no script</p>
<img id="pic" src="http://cdn.example.test:${outside}/pic.svg">
<button id="update">Update now</button>
<script src="http://cdn.example.test:${outside}/lib.js"></script>
<script>
  var rate = 41.62;
  function getJson(url) { return fetch(url, { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('status ' + r.status); return r.json(); }); }
  function refreshRate(then) {
    getJson('http://rates.example.test:${outside}/bank/currency').then(function (list) {
      var row = list.filter(function (x) { return x.currencyCodeA === 840 && x.currencyCodeB === 980; })[0];
      if (!row || !(row.rateBuy > 0)) throw new Error('shape');
      return [row.rateBuy, 'from monobank'];
    }).catch(function () {
      return getJson('http://cdn.example.test:${outside}/currency-api/usd.json').then(function (d) { return [d && d.usd && d.usd.uah, 'market rate']; });
    }).then(function (r) { if (r[0] > 0) { rate = r[0]; document.getElementById('rate').textContent = 'Now ' + rate.toFixed(2) + ' ₴ per $, ' + r[1] + '.'; then(true); } else then(false); }, function () { then(false); });
  }
  document.getElementById('update').onclick = function () {
    var status = document.getElementById('status');
    status.textContent = 'Updating…';
    refreshRate(function (ok) { status.textContent = ok ? 'Updated.' : 'Could not get a rate right now. The saved rate stays in use.'; });
  };
  window.postOutside = function () {
    return fetch('http://rates.example.test:${outside}/bank/save', { method: 'POST', body: '{}' }).then(function () { return 'sent'; }, function () { return 'failed'; });
  };
  window.socketState = 'connecting';
  try {
    var socket = new WebSocket('ws://live.example.test:${outside}/ticks');
    socket.onopen = function () { window.socketState = 'open'; };
    socket.onclose = function () { window.socketState = 'closed'; };
  } catch (e) { window.socketState = 'refused'; }
</script>
</body></html>`;

/** Two servers on this machine: the app, and "the internet" (bank, CDN, live ticks), reached by name through the browser's resolver. */
async function servers() {
  const outsideSeen = [];
  const outside = createServer((req, res) => {
    outsideSeen.push(`${req.headers.host.split(":")[0]} ${req.method} ${req.url}`);
    res.setHeader("access-control-allow-origin", "*");
    if (req.url === "/lib.js") return res.end("document.getElementById('lib').textContent = 'script ran';");
    if (req.url === "/pic.svg") {
      res.setHeader("content-type", "image/svg+xml");
      return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>');
    }
    res.setHeader("content-type", "application/json");
    if (req.url === "/bank/currency") return res.end(JSON.stringify([{ currencyCodeA: 840, currencyCodeB: 980, rateBuy: 45.45 }]));
    if (req.url === "/currency-api/usd.json") return res.end(JSON.stringify({ usd: { uah: 45.5 } }));
    res.statusCode = 404;
    res.end("{}");
  });
  outside.on("upgrade", (req, socket) => {
    outsideSeen.push(`${req.headers.host.split(":")[0]} UPGRADE ${req.url}`);
    socket.destroy();
  });
  await new Promise((resolve) => outside.listen(0, "127.0.0.1", resolve));
  const outsidePort = outside.address().port;
  const app = createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(PAGE(outsidePort));
  });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  return {
    base: `http://127.0.0.1:${app.address().port}`,
    outsideSeen,
    close: () => {
      app.close();
      outside.close();
    },
  };
}

/** Open the page as the capture opens it, press Update now, and read what it shows. `rules` are a frame's own network rules. */
async function pressUpdate(browser, base, rules = []) {
  const context = await openContext(browser, {}, { who: "test", origin: base });
  try {
    const page = await context.newPage();
    const control = await applyNetwork(page, mergeNetwork(undefined, rules));
    await page.goto(`${base}/`);
    await page.waitForFunction(() => document.getElementById("pic").complete);
    await page.click("#update");
    await page.waitForFunction(() => !/Updating/.test(document.getElementById("status").textContent) && document.getElementById("status").textContent !== "");
    await page.waitForTimeout(300);
    const posted = await page.evaluate(() => window.postOutside());
    const shown = await page.evaluate(() => ({
      rate: document.getElementById("rate").textContent,
      status: document.getElementById("status").textContent,
      lib: document.getElementById("lib").textContent,
      picture: document.getElementById("pic").naturalWidth,
      socket: window.socketState,
    }));
    shown.posted = posted;
    await control.dispose();
    return shown;
  } finally {
    await context.close();
  }
}

needsProject("in a real browser, a press that fetches a rate from another host shows the live rate; a post or a socket to it never leaves; pictures and scripts from a CDN load", async () => {
  const require = createRequire(path.join(PROJECT, "package.json"));
  const { chromium } = require("playwright");
  const net = await servers();
  allowReads({});
  parseNetwork([], "the canvas", { canvas: true });
  const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP *.example.test 127.0.0.1"] });
  try {
    const shown = await pressUpdate(browser, net.base);
    assert.equal(shown.status, "Updated.");
    assert.equal(shown.rate, "Now 45.45 ₴ per $, from monobank.", "the outside service's answer, as a person sees it");
    assert.equal(shown.lib, "script ran", "a CDN script still loads");
    assert.equal(shown.picture, 10, "a CDN picture still loads");
    assert.equal(shown.posted, "failed", "a post to another host fails as offline");
    assert.notEqual(shown.socket, "open", "a live socket to another host never opens");
    assert.deepEqual(net.outsideSeen.sort(), ["cdn.example.test GET /lib.js", "cdn.example.test GET /pic.svg", "rates.example.test GET /bank/currency"], "only reads left the machine's app");
  } finally {
    await browser.close();
    net.close();
  }
});

needsProject("in a real browser, a frame's network rule answers a request to another host, and nothing leaves", async () => {
  const require = createRequire(path.join(PROJECT, "package.json"));
  const { chromium } = require("playwright");
  const net = await servers();
  allowReads({});
  parseNetwork([], "the canvas", { canvas: true });
  const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP *.example.test 127.0.0.1"] });
  try {
    const shown = await pressUpdate(browser, net.base, [{ answer: "/bank/currency", data: [{ currencyCodeA: 840, currencyCodeB: 980, rateBuy: 40.5 }] }]);
    assert.equal(shown.status, "Updated.");
    assert.equal(shown.rate, "Now 40.50 ₴ per $, from monobank.", "the declared answer");
    assert.ok(!net.outsideSeen.some((line) => /currency/.test(line)), net.outsideSeen.join(", "));
  } finally {
    await browser.close();
    net.close();
  }
});

needsProject("in a real browser, a host the settings allow is read as before", async () => {
  const require = createRequire(path.join(PROJECT, "package.json"));
  const { chromium } = require("playwright");
  const net = await servers();
  parseNetwork([], "the canvas", { canvas: true });
  const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP *.example.test 127.0.0.1"] });
  try {
    await withSettings({ appUrl: net.base, allowReads: ["rates.example.test"] }, async () => {
      const shown = await pressUpdate(browser, net.base);
      assert.equal(shown.status, "Updated.");
      assert.equal(shown.rate, "Now 45.45 ₴ per $, from monobank.", "the allowed host's answer");
      assert.ok(net.outsideSeen.includes("rates.example.test GET /bank/currency"), net.outsideSeen.join(", "));
      assert.ok(!net.outsideSeen.includes("rates.example.test POST /bank/save"), "a write to a named host is still held by the write guard");
      assert.ok(!net.outsideSeen.some((line) => /UPGRADE/.test(line)), "a socket to a host not named stays refused");
    });
  } finally {
    await browser.close();
    net.close();
  }
});
