/**
 * The plain option check's page sends nothing out: a write the page makes on load and its sockets, to another host or to the app's
 * own, are held (the write by `otherHost`, the sockets by the page's socket route in web-plain.mjs `openScreen`).
 *
 * A library from another host is not tested live here: the check's page is served by request interception, and the browser
 * refuses a request from such a page to any local server (net::ERR_FAILED, the server never asked), so a test can stand up no
 * "other host" this page may load from. The decision itself is explorefix2 test 4. Opens a browser: run it alone. Needs the
 * skill's own packages (`NO_SKILL_DEPS`).
 */
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import * as plain from "../platforms/web-plain.mjs";
import { NO_SKILL_DEPS } from "./skill-tools.mjs";

const { default: plainAdapter } = plain;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, "fixtures", "option-bypass", "app");
const made = [];
const servers = [];
after(() => {
  for (const one of servers) one.close();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function budgetApp(appUrl, script) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "explorefix3-cdn-")));
  made.push(root);
  cpSync(FIXTURE, root, { recursive: true });
  writeFileSync(path.join(root, "index.html"), readFileSync(path.join(FIXTURE, "index.html"), "utf8").replace('<script src="app.js"></script>', `<script src="${script}"></script>\n<script src="app.js"></script>`));
  mkdirSync(path.join(root, "design-canvas", "project", "explore", "home", "budget"), { recursive: true });
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ stack: "plain", appUrl }));
  return root;
}

const BUDGET = { id: "budget", states: [{ id: "default" }], options: 2, device: "phone", viewport: { w: 390, h: 844 }, today: { route: "/", steps: [], fullPage: true }, slot: "index.html:14", at: "css=#main.budget" };
const OPTION = `export const option = { label: "Sunny", note: "Coin yellow" };
export const replace = "element";
export const states = { default: ({ app }) => { const screen = app.budget(); screen.classList.add("look-sunny"); return screen; } };
`;

test("the check's page sends nothing out: a write on load and a socket to another host are held", { skip: NO_SKILL_DEPS }, async () => {
  const heard = [];
  const server = http.createServer((request, response) => {
    heard.push(`${request.method} ${request.url}`);
    response.writeHead(204, { "access-control-allow-origin": "*" });
    response.end();
  });
  server.on("upgrade", (request, socket) => {
    heard.push(`socket ${request.url}`);
    socket.destroy();
  });
  await new Promise((resolve) => server.listen({ port: 0, host: "::", ipv6Only: false }, resolve));
  servers.push(server);
  const port = server.address().port;
  const root = budgetApp("http://127.0.0.1:4794", `data:text/javascript,${encodeURIComponent(`fetch("http://127.0.0.1:${port}/save", { method: "POST", body: "{}", mode: "no-cors" }).catch(function () {}); try { new WebSocket("ws://127.0.0.1:${port}/live"); new WebSocket("ws://127.0.0.1:4794/live"); } catch (error) {}`)}`);
  const file = path.join(root, "design-canvas", "project", "explore", "home", "budget", "1-sunny.js");
  writeFileSync(file, OPTION);
  await plainAdapter.lintOption(file, { root, canvasDir: path.join(root, "design-canvas"), slug: "home", question: BUDGET, text: OPTION, words: "", shared: false, inScreen: true });
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.deepEqual(heard, [], "nothing reached the other host");
});

test("the pages read for a React, Vue, Svelte or Next round send nothing out: a write and sockets to another host are held", { skip: NO_SKILL_DEPS }, async () => {
  const { readFrames } = await import("../visual-world.mjs");
  const heard = [];
  const beacon = http.createServer((request, response) => {
    heard.push(`${request.method} ${request.url}`);
    response.writeHead(204, { "access-control-allow-origin": "*" });
    response.end();
  });
  beacon.on("upgrade", (request, socket) => {
    heard.push(`socket ${request.url}`);
    socket.destroy();
  });
  await new Promise((resolve) => beacon.listen({ port: 0, host: "::", ipv6Only: false }, resolve));
  servers.push(beacon);
  const other = beacon.address().port;
  /* The app: a page served from a local server of its own, as a dev server serves it, that writes to the other host on load. */
  const app = http.createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<!doctype html><main><h1>Spending</h1><p>Groceries</p></main><script>fetch("http://127.0.0.1:${other}/save", { method: "POST", body: "{}", mode: "no-cors" }).catch(function () {}); try { new WebSocket("ws://127.0.0.1:${other}/live"); new WebSocket("ws://localhost:${other}/live"); } catch (error) {}</script>`);
  });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  servers.push(app);
  const base = `http://127.0.0.1:${app.address().port}`;
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "explorefix3-reader-")));
  made.push(root);
  mkdirSync(path.join(root, "design-canvas"), { recursive: true });
  const reads = await readFrames({ base, frames: [{ id: "today", route: "/", steps: [], viewport: { w: 390, h: 844 }, mark: null }], settings: {}, root, canvasDir: path.join(root, "design-canvas"), slug: "main", who: "explorefix3" });
  assert.deepEqual(reads.today.blocks?.map((one) => one.text), ["Spending", "Groceries"], JSON.stringify(reads.today));
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.deepEqual(heard, [], "nothing reached the other host from the read page");
  /* The other host is reachable: the same page opened in a browser with no guard reaches it. */
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(`${base}/`);
    const until = Date.now() + 5_000;
    while (heard.length < 2 && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
  } finally {
    await browser.close();
  }
  assert.ok(heard.some((one) => one.startsWith("POST")) && heard.some((one) => one.startsWith("socket")), `unguarded, the page reaches the other host: ${heard.join(", ")}`);
});
