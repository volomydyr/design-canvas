/**
 * The canvas server's token and port kept for a project across restarts, so an app whose bundler does not watch files (Metro
 * with CI=1) still connects: the port file already written names them, and a new start keeps them.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { projectToken, readChannelToken, readServerPort, serverPortText, writeServerPort } from "../server/app-channel.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

test("a project whose port file names a token keeps it when the server starts again; a new project gets this run's", () => {
  const root = mkdtempSync(path.join(tmpdir(), "stable-token-"));
  made.push(root);
  mkdirSync(path.join(root, "design-canvas", "generated"), { recursive: true });
  const fresh = projectToken(root);
  assert.match(fresh, /^[A-Za-z0-9_-]{20,}$/);
  writeFileSync(path.join(root, "design-canvas", "generated", "canvas-server.ts"), serverPortText(4136, "kept-token-from-before"));
  assert.equal(projectToken(root), "kept-token-from-before");
  writeServerPort(root, 4136, { platform: "react-native" });
  assert.equal(readChannelToken(root), "kept-token-from-before", "the token the app's bundle carries");
  assert.equal(readServerPort(root), 4136);
  assert.match(readFileSync(path.join(root, "design-canvas", "generated", "canvas-server.ts"), "utf8"), /CANVAS_SERVER_PORT = 4136;/);
});
