/**
 * The framework web apps end to end: the same small budget app built three ways, each photographed whole by this skill.
 *
 *   tool/tests/fixtures/web-vite-react/   React 18 on Vite 7, React Router (route objects, `<Outlet />`)
 *   tool/tests/fixtures/web-vue/          Vue 3 on Vite 7, Vue Router, `<script setup>` components
 *   tool/tests/fixtures/web-svelte/       Svelte 5 on Vite 7, no SvelteKit (the settings page is a `#/settings` address)
 *
 *   CANVAS_WEB_E2E=1 node --test tool/tests/web-frameworks.e2e.test.mjs   (run alone: it builds and opens browsers for minutes)
 *
 * The fixtures are source only. Each needs its packages installed once, outside the skill, in a folder of its own that this test
 * clones `node_modules` from (the skip reason prints the exact commands):
 *
 *   mkdir -p ~/design-canvas-lab/fixtures/<fixture>-modules
 *   cp <skill>/tool/tests/fixtures/<fixture>/package.json ~/design-canvas-lab/fixtures/<fixture>-modules/
 *   cd ~/design-canvas-lab/fixtures/<fixture>-modules && npm install --no-audit --no-fund
 *
 * Skipped unless CANVAS_WEB_E2E=1 and that folder holds the installed packages. The run copies the fixture to
 * ~/design-canvas-lab/fixtures/<fixture>-<n>/ (CANVAS_WEB_E2E_DIR names another folder), clones the packages in, commits it in
 * a repository of its own, starts its Vite dev server on 127.0.0.1 (the reviewer's app), installs this skill, and runs snap twice,
 * as the skill's own steps do: the screens (`--phone`), then, with screens on record for the Design System to be read from, the
 * Design System of every canvas (`--phone --system-scope all`). The copy and the runs' logs stay for reading.
 *
 * What it proves, per fixture: every tab (pressed), the add-expense sheet and the settings page are frames on the desktop and on
 * the phone; the Design System has the Button part with its primary variant; the Cleanup tab lists Pill as a look-alike of Chip
 * and the button drawn by hand on the settings page.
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

const FIXTURES = path.join(SKILL, "tool", "tests", "fixtures");
const LAB = process.env.CANVAS_WEB_E2E_DIR ? path.resolve(process.env.CANVAS_WEB_E2E_DIR) : path.join(homedir(), "design-canvas-lab", "fixtures");

/* The words that tell the app's screens apart, as every fixture draws them. */
const SCREENS = {
  "the Spending tab": ["Groceries", "Bus pass"],
  "the Bills tab": ["Rent", "Due on the 1st"],
  "the Savings tab": ["Emergency fund", "Summer trip"],
  "the add-expense sheet": ["New expense", "What for"],
  "the settings page": ["Currency", "Week starts on"],
};

/** Where a fixture's installed packages are expected, and the commands that put them there. */
const modulesOf = (fixture) => path.join(LAB, `${fixture}-modules`);
const installLine = (fixture) =>
  `mkdir -p ${modulesOf(fixture)} && cp ${path.join(FIXTURES, fixture, "package.json")} ${modulesOf(fixture)}/ && cd ${modulesOf(fixture)} && npm install --no-audit --no-fund`;

/** Why a fixture's run is skipped, or false. Its packages count as installed when every one its package.json names is there. */
function skipOf(fixture) {
  if (process.env.CANVAS_WEB_E2E !== "1") return "set CANVAS_WEB_E2E=1 to run it (builds and opens browsers for minutes; run it alone)";
  if (NO_SKILL_DEPS) return NO_SKILL_DEPS;
  const wanted = JSON.parse(readFileSync(path.join(FIXTURES, fixture, "package.json"), "utf8"));
  const names = Object.keys({ ...wanted.dependencies, ...wanted.devDependencies });
  const missing = names.filter((name) => !existsSync(path.join(modulesOf(fixture), "node_modules", name, "package.json")));
  return missing.length > 0 ? `${fixture} needs its packages (${missing.join(", ")} missing): ${installLine(fixture)}` : false;
}

/** The next free `<fixture>-<n>` folder under the lab. */
function nextCopy(fixture) {
  mkdirSync(LAB, { recursive: true });
  const pattern = new RegExp(`^${fixture}-(\\d+)$`);
  const taken = readdirSync(LAB)
    .map((name) => pattern.exec(name)?.[1])
    .filter(Boolean)
    .map(Number);
  return path.join(LAB, `${fixture}-${Math.max(0, ...taken) + 1}`);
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
async function answers(url, ms = 60_000) {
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

/** Runs a command to its end without blocking this process, its output written to `log`. */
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

/* Each fixture, and the name its button part carries (a Vue component's file name, a React or Svelte part's). */
const CASES = [
  { fixture: "web-vite-react", button: ["button"] },
  { fixture: "web-vue", button: ["appbutton", "button"] },
  { fixture: "web-svelte", button: ["button"] },
];

for (const { fixture, button } of CASES) {
  test(`${fixture}: the whole app snapped on the desktop and the phone, with its Design System and Cleanup`, { skip: skipOf(fixture), timeout: 45 * 60_000 }, async (t) => {
    const root = nextCopy(fixture);
    const log = (n) => `${root}-snap-${n}.log`;
    t.diagnostic(`the copy: ${root}`);
    t.diagnostic(`snap's output: ${log(1)}, ${log(2)}`);
    cpSync(path.join(FIXTURES, fixture), root, { recursive: true });
    /* The packages cloned in (a copy-on-write clone on APFS, a plain copy elsewhere): Vite serves files only from inside the project. */
    const cloned = spawnSync("cp", ["-cR", path.join(modulesOf(fixture), "node_modules"), path.join(root, "node_modules")], { encoding: "utf8" });
    if (cloned.status !== 0) cpSync(path.join(modulesOf(fixture), "node_modules"), path.join(root, "node_modules"), { recursive: true, verbatimSymlinks: true });

    const git = (...args) => spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.com", ...args], { cwd: root, encoding: "utf8" });
    git("init", "-q");
    git("add", "-A");
    assert.equal(git("commit", "-qm", "Pocket").status, 0, "the copy is committed");

    /* The reviewer's app: the project's own Vite dev server. */
    const port = await freePort();
    const appUrl = `http://127.0.0.1:${port}`;
    const dev = spawn(process.execPath, [path.join("node_modules", "vite", "bin", "vite.js"), "--port", String(port), "--strictPort", "--host", "127.0.0.1"], { cwd: root, stdio: "ignore" });
    try {
      assert.ok(await answers(`${appUrl}/`), `the dev server answers at ${appUrl}`);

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
      const canvasFiles = path.join(canvasDir, "project", "canvases");
      const slugs = existsSync(canvasFiles) ? readdirSync(canvasFiles).filter((one) => one.endsWith(".ts")).map((one) => one.slice(0, -3)) : [];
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
          if (shot) frames.push({ id: screen.id, device: screen.device ?? "desktop", words: (shot.words ?? []).join("\n") });
        }
      }
      t.diagnostic(`frames photographed: ${frames.length} on ${slugs.join(", ") || "no canvas"}`);

      for (const device of ["desktop", "phone"])
        await t.test(`every tab, the sheet and the settings page are photographed ${device} frames`, () => {
          const on = frames.filter((one) => one.device === device);
          const missing = Object.entries(SCREENS)
            .filter(([, words]) => !on.some((one) => words.every((word) => one.words.includes(word))))
            .map(([name]) => name);
          assert.deepEqual(missing, [], `no ${device} frame shows ${missing.join(", ")}; ${device} frames: ${on.map((one) => one.id).join(", ")}`);
        });

      await t.test("the Design System (every canvas) has the Button part with its primary variant", () => {
        const file = path.join(canvasDir, "shots", "_system", "manifest.json");
        assert.ok(existsSync(file), "the Design System was photographed (shots/_system/manifest.json)");
        const sets = readJson(file).sets ?? [];
        const part = sets.find((set) => button.includes(squash(set.name)));
        assert.ok(part, `a Button set; the sets: ${sets.map((set) => set.name).join(", ")}`);
        const rows = (part.blocks ?? []).flatMap((block) => (block.rows ?? []).map((row) => `${row.id} ${row.label}`));
        assert.ok(
          rows.some((row) => /primary/i.test(row)),
          `Button has its primary variant: ${rows.join(", ")}`,
        );
        const pictures = (part.blocks ?? []).flatMap((block) => Object.values(block.cells ?? {})).filter((cell) => cell.hash);
        assert.ok(pictures.length >= 2, `Button's variants are photographed: ${pictures.length} picture(s)`);
      });

      await t.test("the Cleanup tab lists Pill as a look-alike of Chip, and the hand-drawn button", () => {
        const file = path.join(canvasDir, "generated", "cleanup.json");
        assert.ok(existsSync(file), "the setup cleanup ran (generated/cleanup.json)");
        const items = readJson(file).items ?? [];
        const said = items.map((one) => `${one.kind}: ${one.title}`).join("; ");
        assert.ok(
          items.some((one) => one.kind === "alike" && /pill/i.test(one.title) && /chip/i.test(one.title)),
          `an "alike" item names Pill and Chip; the items: ${said || "none"}`,
        );
        assert.ok(
          items.some((one) => one.kind === "copies" && /button/i.test(one.title) && (one.screens ?? []).some((screen) => frames.some((frame) => frame.id === screen.screenId && frame.words.includes("Export as CSV")))),
          `a "copies" item names the button drawn by hand on the settings page; the items: ${said || "none"}`,
        );
      });
    } finally {
      /* Strict: a canvas server `--stop` cannot reach is stopped too, and fails the run, naming it. */
      try {
        stopCanvasServer(root, { strict: true });
      } finally {
        dev.kill();
      }
    }
  });
}
