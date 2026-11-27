/**
 * The plain web app end to end (tool/tests/fixtures/web-plain/): a phone-only app of one HTML file built by a small script, with
 * no package.json, photographed whole on the phone by this skill.
 *
 *   CANVAS_WEB_E2E=1 node --test tool/tests/web-plain.e2e.test.mjs        (run alone: it opens browsers for minutes)
 *
 * Skipped unless CANVAS_WEB_E2E=1. The run copies the fixture to ~/design-canvas-lab/fixtures/web-plain-<n>/ (CANVAS_WEB_E2E_DIR
 * names another folder), builds it with its own build.py, commits it in a repository of its own, serves public/ on 127.0.0.1,
 * installs this skill into it, and runs snap twice, as the skill's own steps do: the screens on the phone (`--phone`), then, with
 * screens on record for the Design System to be read from, the Design System of every canvas (`--phone --system-scope all`).
 * The copy and the run's log stay for reading afterwards.
 *
 * What it proves:
 *   - every tab (pressed, the app has no route for them), the add-expense sheet and the #/settings page are phone frames
 *   - the phone frames show the month of the canvas's fixed date (`clock`), not today's
 *   - the desktop holds one frame per page, each the notice the app shows a big screen, since the app is made for phones (one
 *     canvas per page, SKILL.md "One canvas per page"; the #/settings address is a page of its own)
 *   - the Design System has the .btn part with its primary variant
 *   - the Cleanup tab lists .pill as a look-alike of .chip and the button drawn by hand on the settings page, which copies the look
 *     of the .btn part (on a plain app a hand-drawn control is offered only when it looks like a part: cleanup.mjs `plainItems`)
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { screensFor } from "../dump-screens.mjs";
import { NO_SKILL_DEPS, SKILL, stopCanvasServer, toolFile } from "./skill-tools.mjs";

const FIXTURE = path.join(SKILL, "tool", "tests", "fixtures", "web-plain");
const LAB = process.env.CANVAS_WEB_E2E_DIR ? path.resolve(process.env.CANVAS_WEB_E2E_DIR) : path.join(homedir(), "design-canvas-lab", "fixtures");
const SKIP = process.env.CANVAS_WEB_E2E !== "1" ? "set CANVAS_WEB_E2E=1 to run it (opens browsers for minutes; run it alone)" : NO_SKILL_DEPS;

/* The words that tell the app's screens apart, as the fixture draws them. */
const GATE = "Pocket is made for phones";
const SCREENS = {
  "the Spending tab": ["Groceries", "Bus pass"],
  "the Bills tab": ["Rent", "Due on the 1st"],
  "the Savings tab": ["Emergency fund", "Summer trip"],
  "the add-expense sheet": ["New expense", "What for"],
  "the settings page": ["Currency", "Week starts on"],
};
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The next free `web-plain-<n>` folder under the lab. */
function nextCopy() {
  mkdirSync(LAB, { recursive: true });
  const taken = readdirSync(LAB)
    .map((name) => /^web-plain-(\d+)$/.exec(name)?.[1])
    .filter(Boolean)
    .map(Number);
  return path.join(LAB, `web-plain-${Math.max(0, ...taken) + 1}`);
}

/** A port nothing listens on now. */
const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** Waits until `url` answers 200, up to `ms`. */
async function answers(url, ms = 15_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const response = await fetch(url);
      await response.body?.cancel();
      if (response.ok) return true;
    } catch {
      /* Not listening yet. */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

/** Runs a command to its end without blocking this process (the static server lives in it), its output written to `log`. */
const run = (command, args, { cwd, log }) =>
  new Promise((resolve) => {
    const out = createWriteStream(log);
    let text = "";
    const child = spawn(command, args, { cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk) => {
        text += chunk;
        out.write(chunk);
      });
    child.on("close", (status) => out.end(() => resolve({ status, output: text })));
  });

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const squash = (text) => String(text).toLowerCase().replace(/[^a-z0-9]/g, "");

test("web-plain: the whole app snapped on the phone, with its Design System and Cleanup", { skip: SKIP, timeout: 45 * 60_000 }, async (t) => {
  const root = nextCopy();
  const log = (n) => `${root}-snap-${n}.log`;
  t.diagnostic(`the copy: ${root}`);
  t.diagnostic(`snap's output: ${log(1)}, ${log(2)}`);
  cpSync(FIXTURE, root, { recursive: true });

  /* The project as its team has it: built once, committed (the served folder too, as a site deployed from the repository is). */
  const built = spawnSync("python3", ["build.py"], { cwd: root, encoding: "utf8" });
  assert.equal(built.status, 0, `build.py failed: ${built.stderr}`);
  const git = (...args) => spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", ...args], { cwd: root, encoding: "utf8" });
  git("init", "-q");
  git("add", "-A");
  assert.equal(git("commit", "-qm", "Pocket").status, 0, "the copy is committed");

  const port = await freePort();
  const appUrl = `http://127.0.0.1:${port}`;
  const server = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1", "--directory", "public"], { cwd: root, stdio: "ignore" });
  try {
    assert.ok(await answers(`${appUrl}/`), `the static server answers at ${appUrl}`);

    /* This skill's installer, then the app's address. */
    const installed = spawnSync(process.execPath, [path.join(SKILL, "scripts", "install-canvas.mjs"), "--target", root], { cwd: root, encoding: "utf8" });
    writeFileSync(`${root}-install.log`, `${installed.stdout}\n${installed.stderr}`);
    assert.equal(installed.status, 0, `the install failed: ${(installed.stderr || installed.stdout).trim().split("\n").slice(-5).join("\n")}`);
    const settingsFile = path.join(root, "design-canvas", "settings.json");
    const settings = { ...readJson(settingsFile), appUrl };
    writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`);
    t.diagnostic(`settings: ${JSON.stringify(settings)}`);

    /* The screens first: the Design System is read from what the captured screens drew (SKILL.md, "The Design System's scope"). */
    for (const [n, args] of [[1, ["--phone"]], [2, ["--phone", "--system-scope", "all"]]]) {
      const snap = await run(process.execPath, [toolFile("snap.mjs"), ...args, "--project", root], { cwd: root, log: log(n) });
      t.diagnostic(`snap ${args.join(" ")} exited ${snap.status}: ${snap.output.trim().split("\n").at(-1)}`);
    }

    const canvasDir = path.join(root, "design-canvas");
    const slugs = existsSync(path.join(canvasDir, "project", "canvases")) ? readdirSync(path.join(canvasDir, "project", "canvases")).filter((one) => one.endsWith(".ts")).map((one) => one.slice(0, -3)) : [];
    /* Every frame snap declared, with the words its picture recorded. */
    const frames = [];
    for (const slug of slugs.filter((one) => one !== "design-system")) {
      const screens = (await screensFor(canvasDir, slug)).screens;
      let shots = [];
      try {
        const manifest = readJson(path.join(canvasDir, "shots", slug, "manifest.json"));
        shots = Array.isArray(manifest.shots) ? manifest.shots : Object.entries(manifest.shots ?? {}).map(([screenId, one]) => ({ screenId, ...one }));
      } catch {
        /* Not photographed. */
      }
      for (const screen of screens) {
        const shot = shots.find((one) => one.screenId === screen.id);
        frames.push({ canvas: slug, id: screen.id, device: screen.device ?? "desktop", photographed: Boolean(shot), words: (shot?.words ?? []).join("\n") });
      }
    }
    const phone = frames.filter((one) => one.device === "phone" && one.photographed);
    t.diagnostic(`frames: ${frames.length} declared on ${slugs.join(", ") || "no canvas"}; ${phone.length} photographed on the phone`);

    await t.test("every tab, the sheet and the settings page are photographed phone frames", () => {
      const missing = Object.entries(SCREENS)
        .filter(([, words]) => !phone.some((one) => words.every((word) => one.words.includes(word))))
        .map(([name]) => name);
      assert.deepEqual(missing, [], `no phone frame shows ${missing.join(", ")}; phone frames: ${phone.map((one) => one.id).join(", ")}`);
    });

    await t.test("the phone frames show the month of the canvas's fixed date", () => {
      assert.ok(settings.clock, "the install wrote a fixed date (clock)");
      const month = MONTHS[new Date(settings.clock).getMonth()];
      const spending = phone.filter((one) => SCREENS["the Spending tab"].every((word) => one.words.includes(word)));
      assert.ok(spending.length > 0, "a Spending frame exists");
      assert.ok(
        spending.every((one) => one.words.includes(month)),
        `every Spending frame is headed ${month}: ${spending.map((one) => `${one.id} (${one.words.split("\n")[0]})`).join(", ")}`,
      );
    });

    await t.test("the desktop holds only the phone-only notice, once per page", () => {
      const desktop = frames.filter((one) => one.device === "desktop");
      const pages = slugs.filter((one) => one !== "design-system");
      const listed = desktop.map((one) => `${one.canvas}/${one.id}${one.photographed ? "" : " (not photographed)"}`).join(", ");
      assert.deepEqual([...new Set(desktop.map((one) => one.canvas))].sort(), [...pages].sort(), `one desktop frame on each page's canvas: ${listed}`);
      assert.equal(desktop.length, pages.length, `one desktop frame per page, the notice; there are ${desktop.length}: ${listed}`);
      for (const one of desktop) assert.ok(one.words.includes(GATE), `the desktop frame ${one.canvas}/${one.id} shows "${GATE}": ${one.words.slice(0, 200)}`);
    });

    await t.test("the Design System (every canvas) has the .btn part with its primary variant", () => {
      const file = path.join(canvasDir, "shots", "_system", "manifest.json");
      assert.ok(existsSync(file), "the Design System was photographed (shots/_system/manifest.json)");
      const sets = readJson(file).sets ?? [];
      const btn = sets.find((set) => ["btn", "button"].includes(squash(set.name)));
      assert.ok(btn, `a .btn set; the sets: ${sets.map((set) => set.name).join(", ")}`);
      const rows = (btn.blocks ?? []).flatMap((block) => (block.rows ?? []).map((row) => `${row.id} ${row.label}`));
      assert.ok(rows.length >= 2, `.btn has variants: ${rows.join(", ")}`);
      assert.ok(
        rows.some((row) => /primary/i.test(row)),
        `.btn has its primary variant: ${rows.join(", ")}`,
      );
      const pictures = (btn.blocks ?? []).flatMap((block) => Object.values(block.cells ?? {})).filter((cell) => cell.hash);
      assert.ok(pictures.length >= 2, `.btn's variants are photographed: ${pictures.length} picture(s)`);
    });

    await t.test("the Cleanup tab lists .pill as a look-alike of .chip, and the hand-drawn button", () => {
      const file = path.join(canvasDir, "generated", "cleanup.json");
      assert.ok(existsSync(file), "the setup cleanup ran (generated/cleanup.json)");
      const read = readJson(file);
      const items = Array.isArray(read) ? read : (read.items ?? []);
      const said = items.map((one) => `${one.kind}: ${one.title}`).join("; ");
      assert.ok(
        items.some((one) => one.kind === "alike" && /pill/i.test(one.title) && /chip/i.test(one.title)),
        `an "alike" item names Pill and Chip; the items: ${said || "none"}`,
      );
      assert.ok(
        items.some((one) => one.kind === "copies" && /button/i.test(one.title) && (one.screens ?? []).some((screen) => phone.some((frame) => frame.id === screen.screenId && frame.words.includes("Export as CSV")))),
        `a "copies" item names the button drawn by hand on the settings page; the items: ${said || "none"}`,
      );
    });
  } finally {
    /* Strict: a canvas server `--stop` cannot reach is stopped too, and fails the run, naming it. */
    try {
      stopCanvasServer(root, { strict: true });
    } finally {
      server.kill();
    }
  }
});
