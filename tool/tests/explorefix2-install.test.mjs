/**
 * The installer on a plain HTML app that is already served from its own folder: it writes the app's address into the settings,
 * and its to-do list does not then ask for an address, on another port.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, "..", "..");
const made = [];
const servers = [];
after(() => {
  for (const one of servers) one.kill();
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** A small static server whose process works in `root`, as `python3 -m http.server` started there would. */
async function serve(root, port) {
  const code = `require("node:http").createServer((q, s) => { const f = require("node:path").join(process.cwd(), q.url === "/" ? "index.html" : q.url); require("node:fs").readFile(f, (e, b) => { s.writeHead(e ? 404 : 200); s.end(b); }); }).listen(${port}, "127.0.0.1");`;
  const child = spawn(process.execPath, ["-e", code], { cwd: root, stdio: "ignore" });
  servers.push(child);
  for (let tries = 0; tries < 50; tries += 1) {
    const up = await new Promise((resolve) => {
      const socket = net.connect(port, "127.0.0.1", () => {
        socket.destroy();
        resolve(true);
      });
      socket.on("error", () => resolve(false));
    });
    if (up) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("the test's server did not start");
}

test("an app served from its folder gets its address, and no to-do asks for one", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "explorefix2-install-")));
  made.push(root);
  cpSync(path.join(HERE, "fixtures", "option-bypass", "app"), root, { recursive: true });
  const port = await freePort();
  await serve(root, port);
  const run = spawnSync(process.execPath, [path.join(SKILL, "scripts", "install-canvas.mjs"), "--target", root], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", CANVAS_ANSWERS_FILE: path.join(root, "answers.json") },
    timeout: 120_000,
  });
  const said = `${run.stdout}\n${run.stderr}`;
  const settings = JSON.parse(readFileSync(path.join(root, "design-canvas", "settings.json"), "utf8"));
  assert.equal(settings.appUrl, `http://localhost:${port}`, said);
  assert.match(said, new RegExp(`the app's address is http://localhost:${port}`));
  assert.doesNotMatch(said, /has no address yet/, said);
});
