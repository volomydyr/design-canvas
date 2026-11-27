/**
 * A step a round runs (`spawnCollected` in browser-lifecycle.mjs) is over when its tool has exited, not when every process
 * holding the tool's output pipes has let go.
 *
 *   node --test tool/tests/step-ends-on-exit.test.mjs
 *
 * What these tests prove, with no browser:
 *   - A tool that exits while a process it started keeps its stdout and stderr open still ends its step within a few seconds,
 *     with the tool's own exit code and everything the tool wrote.
 *   - A tool whose pipes close with it ends its step at once, as before.
 *   - capture.mjs ends its process explicitly after its last line, so a handle a library leaves open cannot keep it alive.
 *   - `tee: false` keeps what the tool wrote without writing it on as it comes, for a caller that says it whole at the end.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { EXIT_GRACE_MS, spawnCollected } from "../browser-lifecycle.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(path.join(tmpdir(), "canvas-step-exit-"));
const holders = [];
after(() => {
  for (const pid of holders) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* Already gone. */
    }
  }
  rmSync(dir, { recursive: true, force: true });
});

test("a tool that exits while a process it started still holds its output ends its step, with its code and its words", async () => {
  const pidFile = path.join(dir, "holder.pid");
  const tool = path.join(dir, "leaves-a-holder.mjs");
  /* The holder inherits the tool's stdout and stderr, detached and unreferenced, and outlives the tool by a minute. */
  writeFileSync(
    tool,
    `import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: ["ignore", "inherit", "inherit"], detached: true });
holder.unref();
writeFileSync(${JSON.stringify(pidFile)}, String(holder.pid));
console.log("the work is done");
process.exitCode = 3;
`,
  );
  const began = Date.now();
  const { status, output } = await spawnCollected(process.execPath, [tool], { stdio: ["ignore", "pipe", "pipe"] });
  const took = Date.now() - began;
  holders.push(Number(readFileSync(pidFile, "utf8")));
  assert.equal(status, 3, "the tool's own exit code");
  assert.match(output, /the work is done/, "everything the tool wrote");
  assert.ok(took < EXIT_GRACE_MS + 3000, `the step ended ${took} ms after it began, not when the holder let go`);
});

test("a tool whose pipes close with it ends its step at once", async () => {
  const tool = path.join(dir, "plain.mjs");
  writeFileSync(tool, `console.log("plain"); console.error("and on stderr");\n`);
  const began = Date.now();
  const { status, output } = await spawnCollected(process.execPath, [tool], { stdio: ["ignore", "pipe", "pipe"] });
  assert.equal(status, 0);
  assert.match(output, /plain/);
  assert.match(output, /and on stderr/);
  assert.ok(Date.now() - began < EXIT_GRACE_MS, "no grace is waited when the pipes close with the tool");
});

test("capture.mjs ends its own process after its last line", () => {
  const text = readFileSync(path.join(HERE, "..", "capture.mjs"), "utf8");
  const tail = text.slice(text.lastIndexOf("await closeBrowser(browser);"));
  assert.match(tail, /stream\.write\("", done\)/, "what was written is flushed first");
  assert.match(tail, /process\.exit\(process\.exitCode \?\? 0\);\s*$/, "then the process ends, whatever a library left open");
});

test("a child that cannot start ends its step with 1", async () => {
  const { status } = await spawnCollected(path.join(dir, "no-such-tool"), [], { stdio: ["ignore", "pipe", "pipe"] });
  assert.equal(status, 1);
  assert.equal(spawnSync(process.execPath, ["-e", "0"]).status, 0);
});

test("tee: false keeps the tool's words for the caller and writes none of them on as they come", () => {
  const tool = path.join(dir, "says.mjs");
  writeFileSync(tool, `console.log("from the tool"); console.error("and its stderr");\n`);
  const caller = path.join(dir, "caller.mjs");
  const lifecycle = path.join(HERE, "..", "browser-lifecycle.mjs");
  writeFileSync(
    caller,
    `import { spawnCollected } from ${JSON.stringify(lifecycle)};\n` +
      `const kept = await spawnCollected(process.execPath, [${JSON.stringify(tool)}], { tee: false });\n` +
      `console.log(JSON.stringify(kept));\n`,
  );
  const run = spawnSync(process.execPath, [caller], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr, "", "nothing on the caller's stderr");
  const lines = run.stdout.trim().split("\n");
  assert.equal(lines.length, 1, "only the caller's own line on its stdout");
  const kept = JSON.parse(lines[0]);
  assert.equal(kept.status, 0);
  assert.match(kept.output, /from the tool/);
  assert.match(kept.output, /and its stderr/);
});
