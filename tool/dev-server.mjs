/**
 * design-canvas: is the app at `appUrl` the dev server? Asked once, in seconds, before a round, a snap, an exploration round or
 * the preflight's live pass opens anything, so a production build there is one line and not a slow round.
 *
 * A production build holds only the code it was built from: every edited option file needs a full rebuild before a capture can
 * see it, which takes minutes. A round therefore runs against the dev server, which shows an edit at once. `capture-run.mjs` and
 * `--build` capture a production build on purpose, on their own port, and never ask this.
 *
 * How a Next server is told apart, as measured on `next dev` (webpack and Turbopack) and `next start`:
 *   - The dev server answers the HMR WebSocket upgrade at once with 101, without compiling anything: at `/_next/webpack-hmr`
 *     up to Next 15, at `/_next/hmr` from Next 16 on (webpack and Turbopack alike; Next 16 leaves the old path unanswered), so
 *     both are asked side by side. `next start` answers neither, so those requests end at their timeout.
 *   - Not the dev server: `/__nextjs_launch-editor`, a dev-only path, is asked once. `next start` answers it with its 404 page,
 *     carrying `X-Powered-By: Next.js`, which makes it a production build. A dev server answers it from its own middleware
 *     (400 with no file named), and never compiles a page for it.
 * Anything else (another framework, a header turned off, nothing answering) cannot be told, and is never refused. A web stack
 * with a dev probe of its own (`stack.devProbe` in stack.mjs) is asked after that: Vite's dev server serves its client module at
 * `/@vite/client`, which `vite preview` and a static server do not, so it answers "dev"; no other stack is ever "production".
 *
 * Before any of that, a build-step app's `prepare` command runs when it is due (prepare.mjs), so the round opens what its
 * sources say now; one that fails stops the round with its last lines.
 *
 * The same check measures memory (`app-health.mjs`): only a machine short of memory stops the run, after a short wait, since it
 * makes every frame crawl. The dev server's size is said in one line and the run goes on: a dev server grows while it compiles
 * pages. This server is the reviewer's, not one the run started, so it is never told to restart; a caller that started its own
 * passes `health: { ownServer: true }` and gets the restart advice, naming the dev command, as `restart`.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";

import { checkAppHealth, stopClause } from "./app-health.mjs";
import { prepareProject } from "./prepare.mjs";
import { webStackOf } from "./production-app.mjs";
import { nativeApp } from "./project-root.mjs";

/** Where a Next dev server answers its HMR upgrade: up to Next 15, and from Next 16 on. */
export const NEXT_HMR_PATHS = ["/_next/webpack-hmr", "/_next/hmr"];

/** Whether the HMR upgrade at `pathname` is answered with 101 within `timeoutMs`. */
function hmrAnswers(url, pathname, timeoutMs) {
  return new Promise((resolve) => {
    const client = url.protocol === "https:" ? https : http;
    let done = false;
    const finish = (value, socket) => {
      if (done) return;
      done = true;
      socket?.destroy();
      request.destroy();
      resolve(value);
    };
    const request = client.request({
      host: url.hostname.replace(/^\[|\]$/g, ""),
      port: url.port || (url.protocol === "https:" ? 443 : 80),
      path: pathname,
      /* The key is 16 random bytes, as the WebSocket handshake requires: Next's server refuses any other with a 400. */
      headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": randomBytes(16).toString("base64") },
    });
    request.on("upgrade", (response, socket) => finish(response.statusCode === 101, socket));
    request.on("response", (response) => {
      response.resume();
      finish(false);
    });
    request.on("error", () => finish(false));
    request.setTimeout(timeoutMs, () => finish(false));
    request.end();
  });
}

/** Whether the stack's own dev-only module answers at `clientPath` (under the address's path too): a script, so a dev server. */
async function clientAnswers(url, prefix, clientPath, timeoutMs) {
  for (const one of [...new Set([clientPath, `${prefix}${clientPath}`])]) {
    try {
      const response = await fetch(new URL(one, url), { redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
      await response.body?.cancel();
      if (response.ok && /javascript/i.test(response.headers.get("content-type") ?? "")) return true;
    } catch {
      /* No answer in time: not this one. */
    }
  }
  return false;
}

/**
 * The server mode at `appUrl`: "dev", "production" (a Next production build) or "unknown". Two upgrade requests side by side
 * (`NEXT_HMR_PATHS`) for a dev server, one more for anything else; never a page, which a dev server would compile. `devProbe` is the web stack's own (`stack.devProbe`): its
 * `clientPath` is asked last, and answers "dev" only.
 */
export async function serverMode(appUrl, { upgradeTimeoutMs = 1_500, requestTimeoutMs = 3_000, devProbe = null } = {}) {
  let url;
  try {
    url = new URL(appUrl);
  } catch {
    return "unknown";
  }
  if (!/^https?:$/.test(url.protocol)) return "unknown";
  /* At the root, and under the address's own path too, which is where an app with a basePath serves it. */
  const prefix = url.pathname.replace(/\/+$/, "");
  const paths = [...new Set(NEXT_HMR_PATHS.flatMap((one) => [one, `${prefix}${one}`]))];
  /* The first upgrade answered decides: the path a server leaves unanswered is not waited out. */
  const upgraded = await new Promise((resolve) => {
    let left = paths.length;
    for (const one of paths)
      hmrAnswers(url, one, upgradeTimeoutMs).then((answered) => {
        left -= 1;
        if (answered || left === 0) resolve(answered);
      });
  });
  if (upgraded) return "dev";
  try {
    const response = await fetch(new URL("/__nextjs_launch-editor", url), { redirect: "manual", signal: AbortSignal.timeout(requestTimeoutMs) });
    await response.body?.cancel();
    if (response.status === 404 && /\bNext\.js\b/i.test(response.headers.get("x-powered-by") ?? "")) return "production";
  } catch {
    /* No answer in time: nothing can be told. */
  }
  if (typeof devProbe?.clientPath === "string" && (await clientAnswers(url, prefix, devProbe.clientPath, requestTimeoutMs))) return "dev";
  return "unknown";
}

/**
 * How this project starts its dev server: `{ command, port }`. The `dev` script through the project's package manager (read from
 * its lock file), else its stack's own command: Next's for a Next app (and when no stack is found, as before), Vite's for a Vite
 * app, and null for a stack with no dev server of its own (a plain app is served as it is). `port` is the one the script names,
 * or null.
 */
export function devCommand(root) {
  let scripts = {};
  try {
    scripts = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).scripts ?? {};
  } catch {
    /* No package.json: Next's own command. */
  }
  const dev = typeof scripts.dev === "string" ? scripts.dev : null;
  const has = (file) => existsSync(path.join(root, file));
  const manager = has("pnpm-lock.yaml") ? "pnpm dev" : has("yarn.lock") ? "yarn dev" : has("bun.lockb") || has("bun.lock") ? "bun run dev" : "npm run dev";
  const port = Number((dev ?? "").match(/(?:--port|-p)[\s=]+(\d{2,5})\b/)?.[1]) || null;
  const stack = dev ? null : webStackOf(root);
  const own = !stack || stack.kind === "next" ? "npx next dev" : stack.bundler === "vite" ? "npx vite" : null;
  return { command: dev ? manager : own, port };
}

/** The refusal: one or two plain sentences, naming the dev command and, when it serves elsewhere, where to point `appUrl`. */
export function productionLine(appUrl, root) {
  const { command, port } = devCommand(root);
  let elsewhere = "";
  try {
    const url = new URL(appUrl);
    if (port && Number(url.port || (url.protocol === "https:" ? 443 : 80)) !== port)
      elsewhere = ` (it serves on :${port}, so write "appUrl": "${url.protocol}//${url.hostname}:${port}" in design-canvas/settings.json)`;
  } catch {
    /* Not an address: the command alone. */
  }
  return `${appUrl} is a production build (next start), which shows an edited screen only after a full rebuild; this run needs the dev server, which shows it at once. Start it with \`${command}\`${elsewhere} and run again.`;
}

/**
 * The one check every round-like tool calls before it opens anything: `{ mode, problem }` (and `restart` when there is advice), `problem` the refusal line when
 * `appUrl` is a production build, or when this machine is short of memory (`app-health.mjs`), else null. Exempt from the
 * dev-server question: an explicit production build (`build`, recorded as "production"), a native app photographed in the
 * simulator ("simulator"), and no address (the tool's own check names it); for those only the machine's memory is asked. What was
 * measured is printed as one line when the run goes on. `health` passes options to the memory check (tests inject a reader;
 * `ownServer` asks for `restart`, the advice for a server this run started).
 */
export async function checkDevServer({ appUrl, root, build = false, health = {}, ...probe }) {
  const phone = nativeApp(root);
  /* A web app's prepare first (a phone app's build is its adapter's): what the round opens is what its sources say now. */
  if (!phone) {
    const prepared = await prepareProject({ root });
    if (prepared.error) return { mode: "unknown", problem: `the app could not be prepared: ${prepared.error}` };
    if (prepared.rebuilt) console.log(`prepared the app: ${prepared.why}`);
  }
  const native = !build && phone;
  const served = !build && !native && appUrl;
  /* The restart advice, for a caller whose own server this is (`health.ownServer`): a fresh dev server, never a production build. */
  const command = devCommand(root).command;
  const fix = (found) => `${stopClause(found)} and ${command ? `start a fresh dev server with \`${command}\`` : "start the app's server again"}`;
  const devProbe = native || build ? null : (webStackOf(root)?.devProbe ?? null);
  const [mode, memory] = await Promise.all([
    build ? "production" : native ? "simulator" : appUrl ? serverMode(appUrl, { ...probe, devProbe }) : "unknown",
    checkAppHealth({ appUrl: served || null, fix, ...health }),
  ]);
  if (served && mode === "production") return { mode, problem: productionLine(appUrl, root) };
  if (memory.line) console.log(memory.line);
  return { mode, problem: memory.problem, ...(memory.restart ? { restart: memory.restart } : {}) };
}
