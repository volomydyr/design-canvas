/**
 * The app as a production build (tool/production-app.mjs): the run waits for the server to answer, a server that stops says why
 * with its last lines, and a page behind sign-in counts as opened without following its redirect.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { openOnce, productionApp } from "../production-app.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A folder with a build that does nothing and the given server script. */
function project(server) {
  const root = mkdtempSync(path.join(tmpdir(), "production-app-"));
  made.push(root);
  writeFileSync(path.join(root, "build.mjs"), "process.exit(0);\n");
  writeFileSync(path.join(root, "server.mjs"), server);
  return root;
}

/** A port nothing listens on right now. */
const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const start = async (root, extra = {}) =>
  productionApp({ root, canvas: "tasks", port: await freePort(), pinned: true, buildCmd: "node build.mjs", serveCmd: "node server.mjs {port}", ...extra });

/* Answers after a delay; a gated page redirects to an address nothing serves, and /crash stops the server. */
const SLOW = `import http from "node:http";
setTimeout(() => {
  http
    .createServer((request, response) => {
      if (request.url === "/product/1") return response.writeHead(307, { location: "http://127.0.0.1:9/auth/login" }).end();
      if (request.url === "/crash") {
        console.log("Error: the page threw while rendering");
        return process.exit(3);
      }
      response.writeHead(404).end();
    })
    .listen(Number(process.argv[2]));
}, 1500);
`;

test("a server that starts slowly is waited for, and only then is the app handed over", async () => {
  const root = project(SLOW);
  const at = Date.now();
  const app = await start(root, { startTimeoutMs: 20_000 });
  try {
    assert.equal(app.error, undefined, app.error);
    assert.ok(Date.now() - at >= 1400, "handed over only once it answered");
    assert.equal(await openOnce(app.base, "/product/1"), null, "a redirect to sign-in is the server's answer, not followed to an address nothing serves");
    assert.equal(await openOnce(app.base, "/missing", { retries: 0 }), "/missing answered 404");
    assert.equal(app.stopped(), null, "running");
    assert.match((await openOnce(app.base, "/crash")) ?? "", /^\/crash: fetch failed/);
    await new Promise((done) => setTimeout(done, 300));
    assert.match(app.stopped() ?? "", /exited with code 3; its last lines:\n {4}Error: the page threw while rendering/, "a server that stops later says why");
  } finally {
    app.stop?.();
  }
});

test("a server that exits at once is reported at once, with its last lines and the reason", async () => {
  const root = project(`console.log("Error: Could not find a production build in the '.next-canvas' directory.");\nconsole.error("stopping");\nprocess.exit(1);\n`);
  const at = Date.now();
  const app = await start(root, { startTimeoutMs: 30_000 });
  assert.ok(Date.now() - at < 10_000, "never waits out the timeout");
  assert.match(app.error ?? "", /^the server \(node server\.mjs \d+\) exited with code 1; its last lines:/);
  assert.match(app.error, /Could not find a production build in the '\.next-canvas' directory\./, "its own output, which used to be swallowed");
  assert.match(app.error, /stopping/);
});

test("a server that never answers is given up on at the timeout, with what it printed", async () => {
  const root = project(`console.log("listening somewhere else");\nsetInterval(() => {}, 1000);\n`);
  const app = await start(root, { startTimeoutMs: 1_500 });
  assert.match(app.error ?? "", /nothing answered on http:\/\/localhost:\d+ within 2 s; the server's last lines:\n {4}listening somewhere else/);
});

test("a request that fails names its cause", async () => {
  const port = await freePort();
  assert.match((await openOnce(`http://127.0.0.1:${port}`, "/product/1")) ?? "", new RegExp(`^/product/1: fetch failed \\(ECONNREFUSED 127\\.0\\.0\\.1:${port}\\)$`));
});
