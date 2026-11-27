/**
 * The canvas's own server (tool/serve.mjs, tool/server/, tool/app/dist/).
 *
 *   node --test tool/tests/serve.test.mjs
 *
 * Parity: every method and guard of the comments and shots API is sent three ways over the same fixture: to the server over
 * HTTP, to the handlers a Next app's route stubs re-export (the current core, called the in-app way, rooted at the cwd), and,
 * when this checkout's history has it, to the routes as they were before the server existed (`BEFORE`, with `next/server`
 * replaced by a stand-in). Status, body and the review file afterwards must match.
 *
 * Needs the skill's own dependencies (`npm install` at the skill root): esbuild for the bundles, and for the build test the
 * viewer's build dependencies.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { LIVE_HEADER } = await import(pathToFileURL(path.join(SKILL, "tool", "passed-state.mjs")).href);
const FIXTURE = path.join(SKILL, "tool", "tests", "fixtures", "design-sample", "design-canvas");
const SERVE = path.join(SKILL, "tool", "serve.mjs");
/** The last commit whose routes ran only inside a Next app. */
const BEFORE = "8178227";

const require = createRequire(path.join(SKILL, "package.json"));
const esbuild = (() => {
  try {
    return require("esbuild");
  } catch {
    return null;
  }
})();
const noEsbuild = esbuild ? false : "run npm install at the skill root first";

const scratch = mkdtempSync(path.join(tmpdir(), "canvas-serve-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A project holding a fresh copy of the sample canvas, with its review file under git as the tools leave it. */
function project(name) {
  const root = path.join(scratch, name);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  cpSync(FIXTURE, path.join(root, "design-canvas"), { recursive: true, filter: (from) => !from.includes(`${path.sep}rounds`) });
  return realpathSync(root);
}

/** A TypeScript module bundled for node and imported fresh. `alias` maps imports (next/server for the old routes). */
async function bundle(entry, out, alias = {}) {
  await esbuild.build({ entryPoints: [entry], bundle: true, format: "esm", platform: "node", target: "node18", outfile: out, alias, logLevel: "silent" });
  return import(`${pathToFileURL(out).href}?at=${Date.now()}-${Math.random()}`);
}

const NEXT_SERVER = `export class NextResponse extends Response {
  static json(body, init = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
    return new NextResponse(JSON.stringify(body), { ...init, headers });
  }
}
`;

/** The core at the commit before the server, or null when this checkout does not hold that commit. */
function beforeCore() {
  try {
    execFileSync("git", ["-C", SKILL, "cat-file", "-e", `${BEFORE}^{commit}`], { stdio: "ignore" });
  } catch {
    return null;
  }
  const dir = path.join(scratch, "before");
  if (existsSync(path.join(dir, "core"))) return dir;
  mkdirSync(dir, { recursive: true });
  const tar = execFileSync("git", ["-C", SKILL, "archive", BEFORE, "core"], { maxBuffer: 64 << 20 });
  execFileSync("tar", ["-x", "-C", dir], { input: tar });
  writeFileSync(path.join(dir, "next-server.mjs"), NEXT_SERVER);
  return dir;
}

const PNG = `data:image/png;base64,${readFileSync(path.join(FIXTURE, "comments", "sample", "c1.png")).toString("base64")}`;
const json = () => ({ "content-type": "application/json" });

/**
 * The scenarios, in order, each a request: [label, method, path and query, headers, body]. The same list goes to every
 * implementation, and each one starts from its own fresh copy of the fixture.
 */
const LOCAL = { host: "localhost" };
const SCENARIOS = [
  ["read the review", "GET", "/api/design-canvas/comments?canvas=sample", LOCAL],
  ["read with no canvas named", "GET", "/api/design-canvas/comments", LOCAL],
  ["read a malformed slug", "GET", "/api/design-canvas/comments?canvas=..%2Fetc", LOCAL],
  ["read from another host", "GET", "/api/design-canvas/comments?canvas=sample", { host: "evil.example" }],
  ["read through a loopback address", "GET", "/api/design-canvas/comments?canvas=sample", { host: "127.0.0.1:9" }],
  ["read through *.localhost", "GET", "/api/design-canvas/comments?canvas=sample", { host: "canvas.localhost" }],
  ["post a comment", "POST", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { note: "Too tight", screenId: "home", region: { xPct: 1, yPct: 2, wPct: 30, hPct: 20 }, image: PNG, label: "Home", route: "/home" }],
  ["post without a note", "POST", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { screenId: "home", region: { xPct: 1, yPct: 2, wPct: 3, hPct: 4 }, image: PNG }],
  ["post on a frame with no picture", "POST", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { note: "x", screenId: "nowhere", region: { xPct: 1, yPct: 2, wPct: 3, hPct: 4 }, image: PNG }],
  ["post without a picture", "POST", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { note: "x", screenId: "home", region: { xPct: 1, yPct: 2, wPct: 3, hPct: 4 } }],
  ["post a bad region", "POST", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { note: "x", screenId: "home", region: { xPct: "a" }, image: PNG }],
  ["post as text/plain", "POST", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, "content-type": "text/plain" }, "{}"],
  ["post a body that is not JSON", "POST", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, "{not json"],
  ["post a body declared too large", "POST", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json(), "content-length-claim": String(26 * 1024 * 1024) }, { note: "x" }],
  ["post from another origin", "POST", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json(), origin: "http://evil.example" }, { note: "x" }],
  ["post from another site", "POST", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json(), "sec-fetch-site": "cross-site" }, { note: "x" }],
  ["post from the same origin", "POST", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json(), origin: "http://localhost", "sec-fetch-site": "same-origin" }, { note: "Same origin", screenId: "welcome", region: { xPct: 1, yPct: 2, wPct: 3, hPct: 4 }, image: PNG }],
  ["edit a note", "PATCH", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { id: "c4", note: "Edited words" }],
  ["empty a note", "PATCH", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { id: "c4", note: "  " }],
  ["edit two at once", "PATCH", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { ids: ["c4", "c5"], note: "x" }],
  ["edit an unknown id", "PATCH", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { id: "c99", note: "x" }],
  ["patch with no id", "PATCH", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, {}],
  ["answer a comment", "PATCH", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { id: "c5", answer: "Because of the grid" }],
  ["an empty answer", "PATCH", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { id: "c5", answer: " " }],
  ["reopen with a new picture", "PATCH", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { id: "c1", reopen: true, note: "Still wrong", image: PNG, shotHash: "abc" }],
  ["mark consumed", "PATCH", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { ids: ["c4"], consumed: true }],
  ["unmark consumed", "PATCH", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { ids: ["c4"], consumed: false }],
  ["like an option", "PATCH", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { verdict: { screenId: "list-compact", value: "like" } }],
  ["clear a verdict", "PATCH", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { verdict: { screenId: "list-cards", value: null } }],
  ["a verdict with a bad value", "PATCH", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { verdict: { screenId: "list-cards", value: "love" } }],
  ["a verdict with no screen", "PATCH", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { verdict: { value: "like" } }],
  ["approve screens", "PATCH", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { reviewed: ["sign-in-error"] }],
  ["the first visit", "PATCH", "/api/design-canvas/comments?canvas=sample", { ...LOCAL, ...json() }, { viewed: true }],
  ["patch from another host", "PATCH", "/api/design-canvas/comments?canvas=sample", { host: "evil.example", ...json() }, { id: "c4", note: "x" }],
  ["delete one", "DELETE", "/api/design-canvas/comments?canvas=sample&id=c3", LOCAL],
  ["delete a batch", "DELETE", "/api/design-canvas/comments?canvas=sample&ids=c2,c5", LOCAL],
  ["delete a malformed id", "DELETE", "/api/design-canvas/comments?canvas=sample&id=..%2Fc1", LOCAL],
  ["delete with no id", "DELETE", "/api/design-canvas/comments?canvas=sample", LOCAL],
  ["delete a malformed slug", "DELETE", "/api/design-canvas/comments?canvas=Trips&id=c1", LOCAL],
  ["delete from another site", "DELETE", "/api/design-canvas/comments?canvas=sample&id=c4", { ...LOCAL, "sec-fetch-site": "cross-site" }],
  ["read after the changes", "GET", "/api/design-canvas/comments?canvas=sample", LOCAL],
  ["clear all", "DELETE", "/api/design-canvas/comments?canvas=sample&all=1", LOCAL],
  ["read after clear all", "GET", "/api/design-canvas/comments?canvas=sample", LOCAL],
  ["the shots manifest", "GET", "/api/design-canvas/shots?canvas=sample", LOCAL],
  ["the manifest with no canvas named", "GET", "/api/design-canvas/shots", LOCAL],
  ["the manifest of an unknown canvas", "GET", "/api/design-canvas/shots?canvas=nope", LOCAL],
  ["a picture", "GET", "/api/design-canvas/shots?canvas=sample&id=home", LOCAL],
  ["a small picture, served full size when there is none", "GET", "/api/design-canvas/shots?canvas=sample&id=home&size=small", LOCAL],
  ["a picture of a frame not declared", "GET", "/api/design-canvas/shots?canvas=sample&id=..%2Fmanifest", LOCAL],
  ["the screens the capture reads", "GET", "/api/design-canvas/shots?canvas=sample&screens=1", LOCAL],
  ["the design system manifest, missing", "GET", "/api/design-canvas/shots?canvas=sample&system=1", LOCAL],
  ["a design system cell not in a manifest", "GET", "/api/design-canvas/shots?canvas=sample&system=buttons&cell=a", LOCAL],
  ["an evidence file not named", "GET", "/api/design-canvas/shots?canvas=sample&evidence=x.png", LOCAL],
  ["the shots from another host", "GET", "/api/design-canvas/shots?canvas=sample", { host: "evil.example" }],
];

/** The bits of an answer that must match: status, type, and the body with times and ids of processes taken out. */
/* Times are taken out, and the contract text: it is the core's own words for an agent (they name the tools' paths and change
   with them), not an answer the routes compute. */
const neutral = (key, value) =>
  key === "contract" && typeof value === "string" ? "<contract>" : typeof value === "string" && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) ? "<time>" : value;

async function shape(response) {
  const type = (response.headers.get("content-type") ?? "").split(";")[0];
  const bytes = Buffer.from(await response.arrayBuffer());
  let body;
  if (type === "application/json") body = JSON.parse(bytes.toString("utf8"), neutral);
  else if (type.startsWith("image/")) body = `${bytes.length} bytes`;
  else body = bytes.toString("utf8");
  return { status: response.status, type, body, cache: response.headers.get("cache-control") ?? null };
}

/** The review file on disk after a run, with times and the contract taken out. */
function reviewOnDisk(root) {
  const file = path.join(root, "design-canvas", "comments", "sample.json");
  const text = existsSync(file) ? readFileSync(file, "utf8") : "null";
  return JSON.parse(text, neutral);
}

function requestOf(base, [, method, address, headers, body]) {
  /* Every scenario is the canvas page's own request unless it says otherwise: a browser marks a fetch from the page same-origin. */
  const sent = Object.keys(headers ?? {}).some((key) => key.toLowerCase() === "sec-fetch-site") ? { ...headers } : { ...headers, "sec-fetch-site": "same-origin" };
  /* A declared length larger than the body: only a raw request can send it, so these carry it in a header the runner maps. */
  const claim = sent["content-length-claim"];
  delete sent["content-length-claim"];
  const payload = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
  return { method, url: `${base}${address}`, headers: sent, payload, claim };
}

/** Sends one scenario to a running server over a raw HTTP request, so the Host header is exactly the one given. */
function overHttp(port, scenario) {
  const { method, url, headers, payload, claim } = requestOf("", scenario);
  /* The routes are compared on the files as they are now: a browser's request is otherwise served the last passed round, which only
     the canvas server holds (passed-state.mjs), so each one asks for the live view, as the check's own browser does. */
  const live = { [LIVE_HEADER]: "live" };
  return new Promise((done, fail) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { ...headers, ...live, ...(payload !== undefined ? { "content-length": claim ?? Buffer.byteLength(payload) } : {}) } }, (res) => {
      const parts = [];
      res.on("data", (chunk) => parts.push(chunk));
      res.on("end", () => {
        const head = new Headers();
        for (const [name, value] of Object.entries(res.headers)) if (value !== undefined) head.set(name, Array.isArray(value) ? value.join(", ") : value);
        done(new Response(res.statusCode === 204 ? null : Buffer.concat(parts), { status: res.statusCode, headers: head }));
      });
    });
    req.on("error", fail);
    if (payload !== undefined && claim === undefined) req.end(payload);
    else req.end();
  });
}

/** Sends one scenario to handlers called directly, as Next calls them. */
function inApp(handlers, scenario) {
  const { method, url, headers, payload, claim } = requestOf("http://localhost", scenario);
  const head = new Headers(headers);
  if (claim) head.set("content-length", claim);
  const request = new Request(url, { method, headers: head, body: payload, duplex: "half" });
  const route = url.includes("/shots") ? handlers.shots : handlers.comments;
  const handler = route[method];
  return handler(request);
}

let loadDeclarations;
before(async () => {
  ({ loadDeclarations } = await import(pathToFileURL(path.join(SKILL, "tool", "declarations.mjs")).href));
});

/** Runs every scenario against handlers rooted at a fresh project, in that project as the cwd. */
async function runInApp(name, core, alias = {}, env = {}) {
  const root = project(name);
  const cwd = process.cwd();
  const saved = { ...process.env };
  Object.assign(process.env, env);
  process.chdir(root);
  try {
    const loaded = await loadDeclarations(path.join(root, "design-canvas"));
    const comments = await bundle(path.join(core, "comments-route.ts"), path.join(scratch, `${name}-comments.mjs`), alias);
    const shotsModule = await bundle(path.join(core, "shots-route.ts"), path.join(scratch, `${name}-shots.mjs`), alias);
    const handlers = { comments, shots: shotsModule.shotsRoute(loaded.registry) };
    const results = [];
    for (const scenario of SCENARIOS) results.push([scenario[0], await shape(await inApp(handlers, scenario))]);
    return { results, review: reviewOnDisk(root) };
  } finally {
    process.chdir(cwd);
    for (const key of Object.keys(env)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

async function runServer(name) {
  const root = project(name);
  const { canvasApp, listen } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
  const app = await canvasApp({ projectRoot: root });
  const port = await freePort();
  const close = await listen(app.handle, port);
  try {
    const results = [];
    for (const scenario of SCENARIOS) results.push([scenario[0], await shape(await overHttp(port, scenario))]);
    return { results, review: reviewOnDisk(root) };
  } finally {
    app.stop();
    await close();
  }
}

function freePort() {
  return new Promise((done) => {
    const probe = http.createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });
}

/**
 * The old routes' answers without what has been retired since, so the comparison holds everything else exactly: `suggests`
 * (suggestions hung under a frame), `wireframe` and `still` left the declaration, and so left the projection the capture reads.
 */
const RETIRED = new Set(["suggests", "wireframe", "still"]);
const withoutRetired = (value) =>
  Array.isArray(value)
    ? value.map(withoutRetired)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).filter(([key]) => !RETIRED.has(key)).map(([key, one]) => [key, withoutRetired(one)]))
      : value;
const retiredOut = (run) => ({ ...run, results: run.results.map(([label, answer]) => [label, withoutRetired(answer)]) });
/** Fields the screen list gained after those routes (Open's own address, a deliberate repeat, the coverage edges, a declared
    loading state), and the ones a note gained (when a Hand Off carried it, kept for the walk, approved, the agent's
    question): left out of the comparison with them, as the retired ones are. */
const ADDED = new Set(["openUrl", "repeats", "coverage", "loading", "integrity", "sig", "handedOffAt", "walkKeptAt", "approvedAt", "question", "writtenOn"]);
const withoutAdded = (value) =>
  Array.isArray(value)
    ? value.map(withoutAdded)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).filter(([key]) => !ADDED.has(key)).map(([key, one]) => [key, withoutAdded(one)]))
      : value;
const addedOut = (run) => ({ ...run, results: run.results.map(([label, answer]) => [label, withoutAdded(answer)]), review: withoutAdded(run.review) });

/*
 * Clear All takes only what no Hand Off carried since those routes (core/comments-route.ts): a sent comment stays, a record older
 * than `handedOffAt` counting as sent (core/note-state.mjs), and the answer counts what it cleared and kept. From Clear All on,
 * the server's answers and the review file afterwards are compared without the comments it kept and without the two counts.
 */
const { handedOff } = await import(pathToFileURL(path.join(SKILL, "core", "note-state.mjs")).href);
const CLEAR_ALL = "clear all";
const withoutSent = (body) => {
  if (!body || typeof body !== "object" || !Array.isArray(body.comments)) return body;
  return { ...body, comments: body.comments.filter((one) => !handedOff(one)) };
};
const sentKeptOut = (run) => {
  const from = run.results.findIndex(([label]) => label === CLEAR_ALL);
  assert.ok(from >= 0, "the scenarios hold Clear All");
  const results = run.results.map(([label, answer], at) => {
    if (at < from || !answer?.body) return [label, answer];
    const body = withoutSent(answer.body);
    if (label === CLEAR_ALL) {
      assert.equal(typeof body.cleared, "number", "Clear All says how many it cleared");
      assert.equal(typeof body.kept, "number", "and how many it kept");
      delete body.cleared;
      delete body.kept;
    }
    return [label, { ...answer, body }];
  });
  return { ...run, results, review: withoutSent(run.review) };
};

/* The words a like carries differ from those routes' on purpose: only its first word is compared. */
const LIKE_WORDS = /^Liked\. .*/;
const likeWordsOut = (value) =>
  Array.isArray(value)
    ? value.map(likeWordsOut)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, key === "note" && typeof one === "string" ? one.replace(LIKE_WORDS, "Liked.") : likeWordsOut(one)]))
      : value;
const wordsOut = (run) => ({ ...run, results: likeWordsOut(run.results), review: likeWordsOut(run.review) });

const sameAnswers = (a, b, what) => {
  for (let at = 0; at < a.results.length; at += 1) assert.deepEqual(a.results[at], b.results[at], `${what}: "${a.results[at][0]}"`);
  assert.deepEqual(a.review, b.review, `${what}: the review file afterwards`);
};

describe("the server answers every API request exactly as the in-app routes do", { skip: noEsbuild }, () => {
  test("against the current core called the in-app way", async () => {
    /* The signature covers each run's own timestamps, which the comparison neutralizes: it is left out, the records compared. */
    const unsigned = (value) => (Array.isArray(value) ? value.map(unsigned) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== "sig").map(([key, one]) => [key, unsigned(one)])) : value);
    const server = unsigned(await runServer("server"));
    const app = unsigned(await runInApp("in-app", path.join(SKILL, "core")));
    sameAnswers(server, app, "server vs in-app");
    /* The scenarios are not vacuous: they reach every status the routes give. */
    const statuses = new Set(server.results.map(([, one]) => one.status));
    for (const status of [200, 400, 403, 404, 413, 415]) assert.ok(statuses.has(status), `no scenario answered ${status}`);
  });

  test(`against the routes as they were at ${BEFORE}, before the server`, { skip: beforeCore() ? false : `this checkout does not hold ${BEFORE}` }, async () => {
    const server = wordsOut(retiredOut(addedOut(sentKeptOut(await runServer("server-2")))));
    const old = wordsOut(retiredOut(await runInApp("old-routes", path.join(scratch, "before", "core"), { "next/server": path.join(scratch, "before", "next-server.mjs") })));
    sameAnswers(server, old, `server vs ${BEFORE}`);
  });

});

describe("the server's own addresses", { skip: noEsbuild }, () => {
  let app;
  let root;
  const get = async (address, host = "localhost") => app.answer(new Request(`http://${host}${address}`, { headers: { host } }));
  before(async () => {
    root = project("own");
    writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ appUrl: "http://localhost:3999/" }));
    const { canvasApp } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
    app = await canvasApp({ projectRoot: root, onDeclaration: () => {} });
  });
  after(() => app?.stop());

  test("the page carries the declaration, the app's address and the development environment", async () => {
    const response = await get("/design-canvas/sample");
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<body class="word-break h-full w-full overflow-hidden antialiased" style="background: var\(--canvas-ground\)">/);
    assert.match(html, /"NODE_ENV":"development"/);
    const boot = JSON.parse(html.match(/<script id="design-canvas-boot" type="application\/json">(.*?)<\/script>/s)[1]);
    assert.equal(boot.appUrl, "http://localhost:3999");
    assert.ok(Object.keys(boot.canvases).length >= 2, "the sample's second canvas is missing");
    assert.ok(boot.canvases.sample.flows.length > 0);
  });

  test("the page and the declaration answer only this machine's own names", async () => {
    assert.equal((await get("/design-canvas", "evil.example")).status, 403);
    assert.equal((await get("/api/design-canvas/declaration", "evil.example")).status, 403);
    assert.equal((await get("/design-canvas", "localhost:4100")).status, 200);
  });

  test("the declaration answers 204 while unchanged", async () => {
    const first = await (await get("/api/design-canvas/declaration")).json();
    const again = await get(`/api/design-canvas/declaration?have=${first.stamp}`);
    assert.equal(again.status, 204);
  });

  test("files are served only by their name in dist", async () => {
    assert.equal((await get("/_canvas/canvas.js")).status, 200);
    assert.equal((await get("/_canvas/..%2Fbuild.mjs")).status, 404);
    /* `/_canvas/../build.mjs` is `/build.mjs` once the address is read: an address of the app, sent on to it (here an app that
       is not running answers 502), and never a file of the canvas's own. */
    const outside = await get("/_canvas/../build.mjs");
    assert.notEqual(outside.status, 200);
    assert.doesNotMatch(await outside.text(), /esbuild|tool\/app/);
  });

  test("/ goes to the list; the specimen page goes to the app", async () => {
    assert.equal((await get("/")).headers.get("location"), "/design-canvas");
    assert.equal((await get("/design-canvas/system/buttons?cell=a")).headers.get("location"), "http://localhost:3999/design-canvas/system/buttons?cell=a");
  });

  test("an edit to the screen list is served without a restart, and a broken one keeps the last good list", async () => {
    const flows = path.join(root, "design-canvas", "project", "flows.ts");
    const original = readFileSync(flows, "utf8");
    const before = await (await get("/api/design-canvas/declaration")).json();
    writeFileSync(flows, original.replace('title: "Sample app"', 'title: "Sample app, renamed"'));
    const renamed = await waitFor(async () => {
      const now = await (await get("/api/design-canvas/declaration")).json();
      return now.stamp !== before.stamp ? now : null;
    });
    assert.equal(renamed.canvases.sample.title, "Sample app, renamed");
    writeFileSync(flows, `${original}\nexport const broken = ;\n`);
    const broken = await waitFor(async () => {
      const now = await (await get("/api/design-canvas/declaration")).json();
      return now.error ? now : null;
    });
    assert.equal(broken.canvases.sample.title, "Sample app, renamed", "a failed load dropped the last good declaration");
    writeFileSync(flows, original);
    const back = await waitFor(async () => {
      const now = await (await get("/api/design-canvas/declaration")).json();
      return !now.error && now.canvases.sample.title === "Sample app" ? now : null;
    });
    assert.equal(back.error, null);
  });
});

async function waitFor(probe, ms = 10_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const found = await probe();
    if (found) return found;
    await new Promise((done) => setTimeout(done, 150));
  }
  throw new Error("timed out");
}

describe("starting it", { skip: noEsbuild }, () => {
  const run = (...args) => spawnSync(process.execPath, [SERVE, ...args], { encoding: "utf8", timeout: 60_000 });

  test("a second start reuses the running server and prints the same link; --stop stops it", async () => {
    const root = project("start");
    const port = await freePort();
    const first = run("--project", root, "--port", String(port));
    assert.equal(first.status, 0, first.stderr);
    assert.equal(first.stdout.trim(), `http://localhost:${port}/design-canvas`);
    const record = JSON.parse(readFileSync(path.join(root, "design-canvas", "rounds", "server.json"), "utf8"));
    assert.equal(record.port, port);
    assert.equal(record.project, root);
    try {
      /* No --port: the record names the running one. */
      const second = run("--project", root);
      assert.equal(second.status, 0, second.stderr);
      assert.equal(second.stdout.trim(), first.stdout.trim());
      assert.equal(JSON.parse(readFileSync(path.join(root, "design-canvas", "rounds", "server.json"), "utf8")).pid, record.pid);
      const page = await fetch(`http://127.0.0.1:${port}/design-canvas`);
      assert.equal(page.status, 200);
    } finally {
      const stopped = run("--stop", "--project", root);
      assert.equal(stopped.status, 0, stopped.stderr);
    }
    assert.equal(existsSync(path.join(root, "design-canvas", "rounds", "server.json")), false);
    await assert.rejects(fetch(`http://127.0.0.1:${port}/design-canvas`));
  });

  test("a project without a canvas folder is refused in one line", () => {
    const empty = path.join(scratch, "no-canvas");
    mkdirSync(empty, { recursive: true });
    const result = run("--project", empty);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /has no design-canvas folder/);
  });

});

describe("the declaration loader", { skip: noEsbuild }, () => {
  test("a screen list that imports app code through the project's tsconfig paths loads, even beside a tsconfig of its own", async () => {
    const root = path.join(scratch, "aliases");
    mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
    mkdirSync(path.join(root, "src", "lib"), { recursive: true });
    writeFileSync(path.join(root, "tsconfig.json"), '{\n  // the app\'s own\n  "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["./src/*"] }, },\n}\n');
    writeFileSync(path.join(root, "design-canvas", "tsconfig.json"), "{}\n");
    writeFileSync(path.join(root, "src", "lib", "routes.ts"), 'export const ROUTE = "/things";\n');
    writeFileSync(
      path.join(root, "design-canvas", "project", "flows.ts"),
      'import { ROUTE } from "@/lib/routes";\nexport const CANVASES = { main: { title: "T", note: "n", viewport: { w: 1, h: 1 }, flows: [{ id: "a", title: "A", screens: [{ id: "s", label: "S", route: ROUTE }], edges: [] }] } };\n',
    );
    const loaded = await loadDeclarations(path.join(root, "design-canvas"));
    assert.equal(loaded.registry.main.flows[0].screens[0].route, "/things");
  });
});

test("Open goes to the app's own address when the viewer has one", { skip: noEsbuild }, async () => {
  const types = await bundle(path.join(SKILL, "core", "types.ts"), path.join(scratch, "types.mjs"));
  const screen = { route: "/items", state: "empty" };
  assert.equal(types.openHref(screen), "/items?canvas=empty");
  types.setAppBase("http://localhost:3042/");
  assert.equal(types.openHref(screen), "http://localhost:3042/items?canvas=empty");
  assert.equal(types.openHref({ opens: "https://elsewhere.example/x" }), "https://elsewhere.example/x");
  assert.equal(types.openHref({}, "/taken/at"), "http://localhost:3042/taken/at");
  /* The hover text names the route, not the full address. */
  assert.equal(types.openHint(screen), "Open /items?canvas=empty in a new tab");
  types.setAppBase(null);
  assert.equal(types.openHref(screen), "/items?canvas=empty");
});

test("the committed bundle is exactly what the sources build, and two builds are byte-identical", { skip: (() => {
  try {
    require.resolve("tailwindcss");
    require.resolve("react");
    return false;
  } catch {
    return "the viewer's build dependencies are not installed (npm install at the skill root)";
  }
})(), timeout: 180_000 }, async () => {
  const { build, differences, DIST } = await import(pathToFileURL(path.join(SKILL, "tool", "app", "build.mjs")).href);
  const one = await build(path.join(scratch, "build-1"));
  const two = await build(path.join(scratch, "build-2"));
  assert.deepEqual(differences(one, two), [], "two builds differ");
  assert.deepEqual(differences(one, DIST), [], "dist/ is not what the sources build: run node tool/app/build.mjs");
});

test("Open in the simulator: another page's request is refused without a log line, and a logged address stays one quoted line", { skip: noEsbuild }, async () => {
  const root = project("simulator-open");
  writeFileSync(path.join(root, "design-canvas", "settings.json"), JSON.stringify({ simulator: { linkBase: "exp://127.0.0.1:1/--" } }));
  const { canvasApp } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
  const app = await canvasApp({ projectRoot: root });
  const lines = [];
  const log = console.log;
  console.log = (...args) => lines.push(args.join(" "));
  const press = (to, origin) =>
    app.answer(new Request(`http://localhost/api/design-canvas/open-in-simulator?to=${encodeURIComponent(to)}`, { method: "POST", headers: { host: "localhost", origin } }));
  try {
    assert.equal((await press("/x\nopen /forged: sent to all", "http://elsewhere.example")).status, 403);
    assert.deepEqual(lines, [], "a refused page writes nothing into the log");
    assert.equal((await press(`/x\nopen /forged: sent to all${"y".repeat(400)}`, "http://localhost")).status, 404);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].split("\n").length, 1, "the address cannot start a line of its own");
    assert.ok(lines[0].length < 300, "the address is cut short");
    assert.match(lines[0], /^open "\/x\\nopen \/forged/);
  } finally {
    console.log = log;
    app.stop();
  }
});

test("the project's Design System is a canvas of its own, listed first from the start, photographed or not", { skip: noEsbuild }, async () => {
  const root = project("system-canvas");
  const { canvasApp } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
  const app = await canvasApp({ projectRoot: root });
  const listed = async () => (await (await app.answer(new Request("http://localhost/api/design-canvas/declaration", { headers: { host: "localhost" } }))).json()).canvases;
  try {
    const before = await listed();
    assert.equal(Object.keys(before)[0], "design-system", "listed before it is photographed, so it can teach what it is");
    assert.equal(before["design-system"].system, true);
    /* Before it is photographed, the page's own reads are answered as "none yet", so it shows what it is at once. */
    const read = (query) => app.answer(new Request(`http://localhost/api/design-canvas/shots?${query}`, { headers: { host: "localhost" } }));
    const unbuilt = await read("canvas=design-system&system=1");
    assert.equal(unbuilt.status, 200, "an unbuilt Design System is answered, not refused");
    assert.deepEqual(await unbuilt.json(), { missing: true });
    const noCleanup = await read("canvas=design-system&cleanup=1");
    assert.equal(noCleanup.status, 200, "its Cleanup tab is answered too");
    assert.deepEqual((await noCleanup.json()).items, []);
    const unnamed = await (await read("screens=1")).json();
    assert.doesNotMatch(String(unnamed.error ?? ""), /design-system/, "a request naming no canvas still leaves the unbuilt Design System out");
    mkdirSync(path.join(root, "design-canvas", "shots", "_system"), { recursive: true });
    writeFileSync(path.join(root, "design-canvas", "shots", "_system", "manifest.json"), JSON.stringify({ sets: [] }));
    const canvases = await listed();
    assert.equal(Object.keys(canvases)[0], "design-system");
    assert.equal(canvases["design-system"].system, true);
    assert.equal(canvases["design-system"].title, "Design System");
    const system = await app.answer(new Request("http://localhost/api/design-canvas/shots?canvas=design-system&system=1", { headers: { host: "localhost" } }));
    assert.equal(system.status, 200, "its Design System is served under its own name");
  } finally {
    app.stop();
  }
});
