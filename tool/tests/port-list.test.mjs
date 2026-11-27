/**
 * The list of which project keeps which canvas port: it shrinks, and a start is never refused while a port is free.
 *
 *   node --test tool/tests/port-list.test.mjs
 *
 * The rule itself (`keptPorts`), then the canvas server started for a project while every port of its range is on another
 * project's name.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { keptPorts } from "../server/port-list.mjs";

const TOOL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const scratch = mkdtempSync(path.join(tmpdir(), "canvas-port-list-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

test("a project that is gone leaves the list, and a port belongs to one project", () => {
  const all = { "/work/a": 4100, "/work/gone": 4101, "/work/b": 4102, "/work/c": 4103 };
  const exists = (root) => root !== "/work/gone";
  /* A new project takes a free port: the gone one leaves, the others keep theirs, in their order. */
  assert.deepEqual(keptPorts(all, "/work/new", 4104, exists), { "/work/a": 4100, "/work/b": 4102, "/work/c": 4103, "/work/new": 4104 });
  /* It takes a port another project had: that project is off the list and picks again at its next start. */
  assert.deepEqual(keptPorts(all, "/work/new", 4102, exists), { "/work/a": 4100, "/work/c": 4103, "/work/new": 4102 });
  /* A project that starts again on its own port changes nothing but the gone entry. */
  assert.deepEqual(keptPorts(all, "/work/b", 4102, exists), { "/work/a": 4100, "/work/b": 4102, "/work/c": 4103 });
  assert.deepEqual(Object.keys(keptPorts({ "/work/a": 4100, "/work/b": 4102 }, "/work/a", 4100, () => true)), ["/work/a", "/work/b"], "an unchanged list keeps its order, so nothing is written");
});

test("the canvas server starts while every port of its range is on another project's name", () => {
  const root = path.join(scratch, "project");
  mkdirSync(path.join(root, "design-canvas", "project"), { recursive: true });
  writeFileSync(path.join(root, "package.json"), "{}\n");
  writeFileSync(path.join(root, "design-canvas", "project", "flows.ts"), "export const CANVASES = {};\n");
  const ports = path.join(scratch, "canvas-ports.json");
  const full = Object.fromEntries(Array.from({ length: 100 }, (_, at) => [path.join(scratch, `other-${at}`), 4100 + at]));
  writeFileSync(ports, JSON.stringify(full));
  const run = (...args) => spawnSync(process.execPath, [path.join(TOOL, "serve.mjs"), ...args], { encoding: "utf8", timeout: 60_000, env: { ...process.env, CANVAS_PORTS_FILE: ports } });
  const started = run("--project", root);
  try {
    assert.equal(started.status, 0, started.stderr);
    assert.match(started.stdout.trim(), /^http:\/\/localhost:41\d\d\/design-canvas$/);
    assert.doesNotMatch(started.stderr, /no free port/);
    /* A throwaway project is never written into the list. */
    assert.deepEqual(JSON.parse(readFileSync(ports, "utf8")), full);
  } finally {
    run("--stop", "--project", root);
  }
});
