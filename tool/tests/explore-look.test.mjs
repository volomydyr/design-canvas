/**
 * The builder's one command (explore-look.mjs) and the option check of one direction (option-lint.mjs --direction).
 *
 *   node --test tool/tests/explore-look.test.mjs
 *
 * What these tests prove, with every child command a stand-in and no browser started:
 *   - The order: the shared base is waited for (one line every 30 s, a clear line after 6 minutes), then the build under the
 *     shared lock, then the craft check (with --shots into the direction's built folder, its detector off) while the run is
 *     registered as reading, then --beside only when pictures were saved. The option check and the full craft check (with
 *     Impeccable's detector) run only on the run that would pass; what they find makes it LOOK FAIL and records nothing.
 *   - A picture or icon drawn in the direction's code is refused, by file, line and its first 40 characters; circles, rectangles,
 *     lines, paths built from numbers at run time, pack addresses and icon font classes are not.
 *   - A failed build prints its output and ends the run before anything is measured; a build with nothing new to read is skipped.
 *   - The closing block: "To fix" numbers only the broken things (never a note or a verdict line); the pictures, grouped by page,
 *     absolute; "To judge by eye" at most 14 lines, the heaviest first (craft notes and values off the foundation); the beside
 *     step's own closing advice left out.
 *   - The verdict: LOOK FAIL with 1 while anything is to fix; LOOK AGAIN with 3 on the first clean run and on a clean run whose
 *     pictures did not change visibly (bytes that differ in a sliver only are no change); LOOK PASS with 0 on a clean run whose pictures changed since the previous clean one.
 *   - The build lock on disk: one holder at a time with one line said by the waiting run, a gone holder taken over, readers
 *     waited for before a build.
 *   - Values off the foundation, per kind, var(--...) left alone.
 *   - The option check of one direction: only its own files' problems, and of the comparisons only the lines about it.
 *   - The command line refuses a missing direction with exit 2.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { deflateSync } from "node:zlib";

import { AGAIN_CODE, buildGate, decodePng, visiblyChanged, craftFixLines, craftJudgeLines, drawnPictures, DRAWN_WHY, lintFixLines, lookRun, offFoundation, picturesInOrder, sourcePrint } from "../explore-look.mjs";
import { aboutDirection, lintCanvas } from "../option-lint.mjs";
import { scratch, TOOL, write } from "./explore-start-helpers.mjs";

/** A stand-in build lock: every call kept in order. */
function standInGate({ print = null, last = null } = {}) {
  const calls = [];
  return {
    calls,
    lock: async () => {
      calls.push("lock");
      return () => calls.push("release");
    },
    waitReaders: async () => calls.push("waitReaders"),
    read: () => {
      calls.push("read");
      return () => calls.push("leave");
    },
    print: () => print,
    lastPrint: () => last,
    remember: (build, value) => calls.push(`remember ${value}`),
  };
}

/** A stand-in world: a clock that moves only when slept, child commands answered by name, and every printed line kept. */
function world({ readyAfter = 0, answers = {}, saved = [], before = null, hashes = null, foundation = [], drawn = [], gate = standInGate() } = {}) {
  let clock = 1_000_000;
  const calls = [];
  const said = [];
  const written = [];
  const started = clock;
  return {
    calls,
    said,
    written,
    gate,
    args: {
      root: "/project",
      canvasDir: "/project/design-canvas",
      slug: "main",
      id: "1-ledger",
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      ready: () => clock - started >= readyAfter,
      say: (line) => said.push(line),
      tool: (name) => `/skill/tool/${name}`,
      pictures: () => saved,
      gate,
      record: { read: () => before, write: (value) => written.push(value) },
      hashes: () => hashes ?? Object.fromEntries(saved.map((file) => [path.basename(file), "same"])),
      foundation: async () => foundation,
      drawn: async () => drawn,
      run: async (command, args, opts) => {
        const name = command === process.execPath ? path.basename(args[0]) : "build";
        calls.push({ name, command, args, opts, at: clock });
        if (name !== "build") gate.calls.push(name);
        return answers[name] ?? { code: 0, stdout: "", stderr: "" };
      },
    },
  };
}

const CRAFT_FAIL = {
  code: 1,
  stdout:
    "Budget (1-ledger): text cut off: \"Left in categories\" in .lg-sum\nBudget (1-ledger): note: words at 4.1 to 1\nHistory (1-ledger): a page wider than the screen by 12 px\nCRAFT FAIL (2 line(s) to fix on 3 screen(s); 1 note(s))\n",
  stderr: "",
};
const LINT_FAIL = { code: 1, stdout: "budget/option 1 (Ledger) against today: 12% drawn alike\n", stderr: "option-lint: 1 problem(s):\n  - design-canvas/project/explore/main/budget/1-ledger.js: drops the amount \"$290\" today's screen shows\n" };
const SHOTS = "/project/design-canvas/evidence/main/built/1-ledger";
const SAVED = [`${SHOTS}/budget-full.png`, `${SHOTS}/budget.png`];
const BESIDE = { code: 0, stdout: "wrote design-canvas/evidence/main/built/1-ledger/beside-budget.jpg\nOpen each picture with the Read tool and fix where the built screen drifted from its reference, then photograph again and run --beside again.\n", stderr: "" };

test("the order: base, build under the lock, the craft check with pictures while reading, then beside; the first clean run is LOOK AGAIN", async () => {
  const w = world({
    readyAfter: 65_000,
    saved: SAVED,
    answers: { "explore-map.mjs": BESIDE, "craft-check.mjs": { code: 0, stdout: "CRAFT PASS (3 screen(s) measured; 0 note(s))\n", stderr: "" } },
  });
  const result = await lookRun({ ...w.args, build: "python3 build.py" });
  assert.deepEqual(w.calls.map((one) => one.name), ["build", "craft-check.mjs", "explore-map.mjs"], "no option check on a run that cannot pass");
  assert.deepEqual(w.gate.calls, ["lock", "waitReaders", "remember null", "read", "release", "craft-check.mjs", "leave", "explore-map.mjs"]);
  assert.equal(w.calls[0].opts.shell, true);
  assert.equal(w.calls[0].opts.cwd, "/project");
  assert.deepEqual(w.calls[1].args.slice(1), ["--canvas", "main", "--project", "/project", "--direction", "1-ledger", "--shots", SHOTS, "--no-detector", "--quality"], "the builder's check runs the round's quality rules");
  assert.deepEqual(w.calls[2].args.slice(-2), ["--beside", "1-ledger"]);
  assert.equal(w.said.filter((one) => /^the shared base is still being finished \(\d+ s\)$/.test(one)).length, 2, "one line every 30 s while it waited 65 s");
  assert.ok(!w.said.some((one) => /^Open each picture/.test(one)), "the beside step's own advice is left out");
  assert.equal(result.code, AGAIN_CODE);
  assert.equal(result.last, "LOOK AGAIN (1-ledger: open every picture above, fix what you see, and run this again)");
  assert.equal(w.said.at(-1), result.last);
  assert.deepEqual(result.pictures, [`${SHOTS}/budget.png`, `${SHOTS}/budget-full.png`, `${SHOTS}/beside-budget.jpg`]);
  const block = w.said.slice(w.said.indexOf("== To fix (0)"));
  assert.deepEqual(block.slice(0, 5), ["== To fix (0)", "== The pictures: open every one", ...result.pictures]);
  assert.equal(block[5], "== To judge by eye (nothing here is refused)");
  assert.deepEqual(w.written, [{ hashes: { "budget-full.png": "same", "budget.png": "same" }, at: w.written[0].at }], "the first clean run is recorded");
});

test("a clean run passes only when its pictures changed since the previous clean run", async () => {
  const clean = { "craft-check.mjs": { code: 0, stdout: "CRAFT PASS (1 screen(s) measured; 0 note(s))\n", stderr: "" }, "explore-map.mjs": BESIDE };
  const same = world({ saved: SAVED, answers: clean, before: { hashes: { "budget-full.png": "same", "budget.png": "same" } } });
  const unchanged = await lookRun(same.args);
  assert.equal(unchanged.code, AGAIN_CODE);
  assert.match(unchanged.last, /^LOOK AGAIN \(1-ledger: /);
  assert.deepEqual(same.written, [], "nothing new to record");

  assert.deepEqual(same.calls.map((one) => one.name), ["craft-check.mjs", "explore-map.mjs"], "no option check when the run cannot pass");

  const impeccable = "Budget (1-ledger): note: Impeccable: AI color palette: Cyan gradient background (section.hero)\nCRAFT PASS (1 screen(s) measured; 1 note(s))\n";
  const moved = world({ saved: SAVED, answers: clean, before: { hashes: { "budget-full.png": "same", "budget.png": "old" } } });
  moved.args.run = (inner => async (command, args, opts) => (args.includes("--shots") || path.basename(args[0] ?? "") !== "craft-check.mjs" ? inner(command, args, opts) : (moved.calls.push({ name: "craft-check.mjs", args }), { code: 0, stdout: impeccable, stderr: "" })))(moved.args.run);
  const passed = await lookRun(moved.args);
  assert.equal(passed.code, 0);
  assert.equal(passed.last, "LOOK PASS (1-ledger)");
  assert.equal(moved.written.length, 1, "the new clean run is the one the next is compared with");
  assert.deepEqual(moved.calls.map((one) => one.name), ["craft-check.mjs", "explore-map.mjs", "craft-check.mjs", "option-lint.mjs"], "the run that would pass runs the option check and the full craft check");
  assert.ok(!moved.calls[2].args.includes("--no-detector") && !moved.calls[2].args.includes("--shots"), "the full craft check runs Impeccable's detector and saves no pictures");
  assert.ok(moved.calls[2].args.includes("--quality"), "the full craft check runs the round's quality rules too");
  assert.deepEqual(passed.judge, ["Budget (1-ledger): Impeccable: AI color palette: Cyan gradient background (section.hero)"], "Impeccable's notes are judged on the passing run");

  /* The option check finding a problem on the run that would pass: LOOK FAIL with its lines, nothing recorded, and the next clean run checks again. */
  const lintFails = world({ saved: SAVED, answers: { ...clean, "option-lint.mjs": LINT_FAIL }, before: { hashes: { "budget-full.png": "same", "budget.png": "old" } } });
  const failedPass = await lookRun(lintFails.args);
  assert.equal(failedPass.code, 1);
  assert.equal(failedPass.last, "LOOK FAIL (1-ledger: 1 line(s) to fix)");
  assert.match(failedPass.fixes[0], /^option check: .*drops the amount/);
  assert.deepEqual(lintFails.written, [], "nothing recorded");
  const next = world({ saved: SAVED, answers: clean, before: { hashes: { "budget-full.png": "same", "budget.png": "old" } } });
  assert.equal((await lookRun(next.args)).code, 0, "the next clean run checks again and passes");
  assert.ok(next.calls.some((one) => one.name === "option-lint.mjs"));

  /* Bytes that differ in a sliver only (a transition caught at another frame) are no visible change. */
  const sliver = world({ saved: SAVED, answers: clean, before: { hashes: { "budget-full.png": "same", "budget.png": "old" } } });
  const sliverRun = await lookRun({ ...sliver.args, record: { ...sliver.args.record, copy: (name) => `/copies/${name}` }, compare: () => false });
  assert.equal(sliverRun.code, AGAIN_CODE);
  assert.deepEqual(sliver.written, []);

  const failing = world({ saved: SAVED, answers: { ...clean, "craft-check.mjs": CRAFT_FAIL }, before: { hashes: { "budget.png": "old" } } });
  assert.equal((await lookRun(failing.args)).code, 1);
  assert.deepEqual(failing.written, [], "a run with lines to fix records nothing");
});

test("only the broken things are numbered; notes go under To judge by eye, the heaviest first, at most 14", async () => {
  const DRAWN = "src/looks/ledger.js:12 (M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5): a picture or icon drawn in code";
  const w = world({ answers: { "craft-check.mjs": CRAFT_FAIL, "option-lint.mjs": LINT_FAIL }, drawn: [DRAWN] });
  const result = await lookRun(w.args);
  assert.deepEqual(w.calls.map((one) => one.name), ["craft-check.mjs"], "no build named, no pictures saved, no option check on a failing run");
  assert.deepEqual(w.gate.calls, ["craft-check.mjs"], "no build, no lock");
  assert.equal(result.code, 1);
  assert.equal(result.last, "LOOK FAIL (1-ledger: 3 line(s) to fix)");
  const at = w.said.indexOf("== To fix (3)");
  assert.deepEqual(w.said.slice(at + 1, at + 4), [
    '1. craft: Budget (1-ledger): text cut off: "Left in categories" in .lg-sum',
    "2. craft: History (1-ledger): a page wider than the screen by 12 px",
    `3. drawn: ${DRAWN}`,
  ]);
  assert.deepEqual(result.judge, ["Budget (1-ledger): words at 4.1 to 1"]);
  assert.ok(!w.said.includes("Budget (1-ledger): note: words at 4.1 to 1"), "a note is printed once, in the closing block");

  const notes = Array.from({ length: 20 }, (_, n) => `Budget: note: ${n + 1} texts at 11 px in p (a): small`).join("\n");
  const many = world({ answers: { "craft-check.mjs": { code: 0, stdout: `${notes}\nCRAFT PASS (1 screen(s) measured; 20 note(s))\n`, stderr: "" } }, foundation: [{ weight: 9, line: "9 font sizes off the foundation: 13px, 15px, 17px, 19px, 21px, ..." }] });
  await lookRun(many.args);
  const from = many.said.indexOf("== To judge by eye (nothing here is refused)");
  const listed = many.said.slice(from + 1, many.said.length - 1);
  assert.equal(listed.length, 14);
  assert.equal(listed[0], "Budget: 20 texts at 11 px in p (a): small");
  assert.ok(listed.includes("9 font sizes off the foundation: 13px, 15px, 17px, 19px, 21px, ..."));
  assert.equal(listed.at(-1), "and 8 lighter line(s) of the same kinds");
});

test("a failed build ends the run before anything is measured; an unchanged build is skipped; a base never marked finished fails after 6 minutes", async () => {
  const w = world({ answers: { build: { code: 1, stdout: "", stderr: "SyntaxError: src/looks/ledger.js line 4\n" } }, gate: standInGate({ print: "p1" }) });
  const result = await lookRun({ ...w.args, build: "python3 build.py" });
  assert.deepEqual(w.calls.map((one) => one.name), ["build"]);
  assert.deepEqual(w.gate.calls, ["lock", "waitReaders", "remember null", "release"], "a failed build is forgotten, so the next run builds");
  assert.ok(w.said.includes("  SyntaxError: src/looks/ledger.js line 4"));
  assert.equal(result.last, "LOOK FAIL (1-ledger: 1 line(s) to fix)");
  assert.match(result.fixes[0], /^the build failed \(python3 build\.py, exit 1\)/);

  const skip = world({ gate: standInGate({ print: "p1", last: "p1" }) });
  await lookRun({ ...skip.args, build: "python3 build.py" });
  assert.deepEqual(skip.calls.map((one) => one.name), ["craft-check.mjs"]);
  assert.ok(skip.said.includes("build: skipped, nothing it reads changed since the last build (python3 build.py)"));

  const never = world({ readyAfter: Infinity });
  const waited = await lookRun(never.args);
  assert.deepEqual(never.calls, []);
  assert.equal(never.said.filter((one) => /still being finished \(/.test(one)).length, 12, "a line every 30 s for 6 minutes");
  assert.match(waited.fixes[0], /^the shared base was not marked finished within 6 minutes/);
  assert.equal(waited.code, 1);
});

test("the fix and judge lines read from each tool's output", () => {
  assert.deepEqual(craftFixLines({ code: 2, stdout: "", stderr: "craft-check: the app has no address: start it\n" }), ["craft: the app has no address: start it"]);
  assert.deepEqual(craftFixLines({ code: 0, stdout: "A: note: x\nCRAFT PASS (1 screen(s) measured; 1 note(s))\n", stderr: "" }), []);
  assert.deepEqual(lintFixLines({ code: 1, stderr: "option-lint: there is no map\n" }), ["option check: there is no map"]);
  assert.deepEqual(lintFixLines({ code: 0, stderr: "" }), []);
  assert.deepEqual(
    craftJudgeLines({ stdout: "A: note: 4 texts in p (x) are 3.1 to 1\nA: note: and 6 more of the same kind (contrast)\nA: note: Impeccable: Flat type: x (p.a, p.b, p.c)\nA: note: the control b is 30 by 30 px\nA: cut\n" }).map((one) => one.weight),
    [4, 6, 3, 1],
  );
  assert.deepEqual(picturesInOrder(["/d/history.png", "/d/budget-full.png", "/d/budget.png", "/d/history-full.png"], ["/d/beside-history.jpg", "/d/beside-budget.jpg"]), [
    "/d/history.png",
    "/d/history-full.png",
    "/d/beside-history.jpg",
    "/d/budget.png",
    "/d/budget-full.png",
    "/d/beside-budget.jpg",
  ]);
});

test("a picture or icon drawn in code is refused; shapes computed from data, pack addresses and icon fonts are not", () => {
  const drawnJs = [
    "// <path d=\"M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5\"/> in a comment is not read",
    "var logo = '<svg viewBox=\"0 0 24 24\"><path d=\"M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5\"/></svg>';",
    "el.setAttribute('d', 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0M12 7v5l3 3');",
    "var bg = 'url(\"data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22/>\")';",
    "var face = `<svg><ellipse cx=\"5\"/><ellipse cx=\"9\"/><polygon points=\"1\"/><path d=\"\"/></svg>`;",
  ].join("\n");
  const drawnCss = ".chip { background: url(\"data:image/svg+xml,%3Csvg%3E%3C/svg%3E\") no-repeat; }\n.mark { offset-path: path('M10 80 C 40 10, 65 10, 95 80 S 150 150, 180 80'); }\n";
  const lines = drawnPictures([{ file: "/p/src/looks/x.js", text: drawnJs }, { file: "/p/src/looks/x.css", text: drawnCss }], "/p");
  assert.deepEqual(
    lines.map((one) => one.replace(/ \(.*\): .*$/, "")),
    ["src/looks/x.js:2", "src/looks/x.js:3", "src/looks/x.js:4", "src/looks/x.js:5", "src/looks/x.css:1", "src/looks/x.css:2"],
  );
  assert.equal(lines[0], `src/looks/x.js:2 (M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5): ${DRAWN_WHY}`, "the first 40 characters of the drawing");

  const fine = [
    "var ring = '<svg viewBox=\"0 0 44 44\"><circle cx=\"22\" cy=\"22\" r=\"' + r + '\"/><rect width=\"4\" height=\"' + h + '\"/><line x1=\"0\" x2=\"44\"/></svg>';",
    "arc.setAttribute('d', 'M' + x0 + ' ' + y0 + ' A ' + r + ' ' + r + ' 0 ' + large + ' 1 ' + x1 + ' ' + y1);",
    "var bar = '<path d=\"M' + x + ' ' + y + 'h' + w + 'v' + h + 'h-' + w + 'z\"/>';",
    "var d = points.map(function (p, i) { return (i ? 'L' : 'M') + p.x.toFixed(1) + ' ' + p.y.toFixed(1); }).join(' ');",
    "var BASE = 'https://cdn.jsdelivr.net/npm/mingcute_icon@2.9.72/svg/'; img.src = BASE + 'home_fill.svg';",
    "h('i', { class: 'ph-bold ph-house' }); h('img', { src: PACK + name + '.svg', alt: '' });",
    "var tick = '<path d=\"M5 12l5 5 9-9\"/>';",
  ].join("\n");
  const fineCss = ".hero { background: url(\"https://cdn.jsdelivr.net/npm/@withicons/core@0.6.0/dist/svg/glass/coin.svg\"); }\n.icon::before { font-family: 'Phosphor'; content: '\\e2c2'; }\n";
  assert.deepEqual(drawnPictures([{ file: "/p/a.js", text: fine }, { file: "/p/a.css", text: fineCss }], "/p"), []);
});

test("values off the foundation: one line per kind, five values shown, var(--...) and 0 left alone", () => {
  const css = `.lk-jars .a { font-size: 13px; padding: 0 12px 7px; margin: var(--m, 9px); color: #ABC; background: #ffffff; }
  .lk-jars .b { font-size: 15px; gap: 16px; border-radius: 10px; border-top-left-radius: 3px; --tone: #123456; }
  .lk-jars .c { font-size: 17px; } .d { font-size: 19px } .e { font-size: 21px } .f { font-size: 23px } /* font-size: 99px */`;
  const lines = offFoundation([css], { sizes: [16, 23], spacing: [4, 8, 12, 16], radius: [10], colors: ["#fff", "#aabbcc"], margin: 20 });
  assert.deepEqual(
    lines.map((one) => one.line),
    ["5 font sizes off the foundation: 13px, 15px, 17px, 19px, 21px", "1 spacing values off the foundation: 7px", "1 corner radii off the foundation: 3px", "1 colors off the foundation: #123456"],
  );
  assert.deepEqual(offFoundation([css], null), []);
});

/** A white RGB picture of `w` by `h` with the given pixels black, as PNG bytes (rows filtered "up", as browsers often save them). */
function png(w, h, black = []) {
  const chunk = (type, body) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, "latin1");
    return Buffer.concat([head, body, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const pixels = Buffer.alloc(w * h * 3, 255);
  for (const [x, y] of black) pixels.fill(0, (y * w + x) * 3, (y * w + x) * 3 + 3);
  const rows = [];
  for (let y = 0; y < h; y += 1) {
    const line = pixels.subarray(y * w * 3, (y + 1) * w * 3);
    const up = y ? pixels.subarray((y - 1) * w * 3, y * w * 3) : Buffer.alloc(w * 3);
    rows.push(Buffer.from([2]), Buffer.from(line.map((v, k) => (v - up[k]) & 0xff)));
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

test("a visible change: pixels decoded, a sliver under 0.1% of the picture is none", () => {
  const dir = scratch("look-png");
  const file = (name, bytes) => {
    writeFileSync(path.join(dir, name), bytes);
    return path.join(dir, name);
  };
  const decoded = decodePng(png(3, 2, [[1, 1]]));
  assert.deepEqual([decoded.w, decoded.h, decoded.channels], [3, 2, 3]);
  assert.deepEqual([...decoded.data.subarray(12, 15)], [0, 0, 0]);
  assert.deepEqual([...decoded.data.subarray(9, 12)], [255, 255, 255]);
  const plain = file("plain.png", png(100, 100));
  assert.equal(visiblyChanged(plain, file("sliver.png", png(100, 100, [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]]))), false, "5 of 10,000 pixels");
  assert.equal(visiblyChanged(plain, file("more.png", png(100, 100, Array.from({ length: 20 }, (_, k) => [k, 5])))), true, "20 of 10,000 pixels");
  assert.equal(visiblyChanged(plain, file("taller.png", png(100, 120))), true, "another size");
});

test("the build lock on disk: one holder at a time, a gone holder taken over, readers waited for", async () => {
  const root = scratch("look-lock");
  const canvasDir = path.join(root, "design-canvas");
  const said = [];
  const say = (line) => said.push(line);
  const first = buildGate(canvasDir, { root, pollMs: 20 });
  const second = buildGate(canvasDir, { root, pollMs: 20 });
  const release = await first.lock({ say });
  let got = false;
  const waiting = second.lock({ say }).then((next) => {
    got = true;
    return next;
  });
  await new Promise((done) => setTimeout(done, 150));
  assert.equal(got, false, "the second run waits while the first holds the lock");
  assert.deepEqual(said, [`waiting for another run's build in this project (pid ${process.pid})`]);
  release();
  (await waiting)();
  assert.equal(existsSync(path.join(canvasDir, "rounds", "build-lock")), false);

  /* A holder whose process is gone. */
  const gone = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" }).stdout;
  mkdirSync(path.join(canvasDir, "rounds", "build-lock"), { recursive: true });
  writeFileSync(path.join(canvasDir, "rounds", "build-lock", "owner.json"), JSON.stringify({ pid: Number(gone), tag: "x", at: Date.now() }));
  const taken = await buildGate(canvasDir, { root, pollMs: 20 }).lock({ say: () => assert.fail("a gone holder is never waited for") });
  taken();

  /* A reader still measuring holds the next build back; one whose process is gone does not. */
  const reader = spawn(process.execPath, ["-e", "setTimeout(() => {}, 5000)"]);
  mkdirSync(path.join(canvasDir, "rounds", "build-readers"), { recursive: true });
  writeFileSync(path.join(canvasDir, "rounds", "build-readers", "r.json"), JSON.stringify({ pid: reader.pid, at: Date.now() }));
  writeFileSync(path.join(canvasDir, "rounds", "build-readers", "g.json"), JSON.stringify({ pid: Number(gone), at: Date.now() }));
  const lines = [];
  const done = first.waitReaders({ say: (line) => lines.push(line) });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(lines, ["waiting for 1 other run(s) still measuring the last build before building again"]);
  reader.kill("SIGKILL");
  await done;
  const leave = first.read();
  leave();

  /* What a build reads: changed by an edit, unchanged otherwise. */
  write(root, "src/looks/jars.css", ".a { color: red; }\n");
  const before = sourcePrint(root, ["src"]);
  assert.equal(sourcePrint(root, ["src"]), before);
  await new Promise((resolve) => setTimeout(resolve, 20));
  write(root, "src/looks/jars.css", ".a { color: blue; }\n");
  assert.notEqual(sourcePrint(root, ["src"]), before);
  assert.equal(sourcePrint(root, null), null, "nothing watched: always built");
});

test("the option check of one direction keeps only the lines about it", async () => {
  const options = [
    { id: "1-ledger", file: "/p/x/budget/1-ledger.js", fields: { label: "Ledger" } },
    { id: "2-cards", file: "/p/x/budget/2-cards.js", fields: { label: "Cards" } },
  ];
  const rel = (file) => file.replace("/p/", "");
  assert.equal(aboutDirection("x/budget/1-ledger.js: keeps today's icons", options, "1-ledger", rel), true);
  assert.equal(aboutDirection("x/budget/2-cards.js: keeps today's icons", options, "1-ledger", rel), false);
  assert.equal(aboutDirection("Budget in options 1 (Ledger) and 2 (Cards) share one visual world", options, "2-cards", rel), true);
  assert.equal(aboutDirection("Budget: today's screen was read while the page was still loading", options, "2-cards", rel), true);

  /* A .tsx project: direction 2 draws a raw button, direction 1 does not; each is checked on its own. */
  const root = scratch("lint");
  write(root, "package.json", JSON.stringify({ name: "planner", private: true, dependencies: { next: "15.0.0" } }));
  write(root, "components/ui/card.tsx", "export const Card = (p: any) => <div {...p} />;\n");
  write(root, "app/page.tsx", 'import { Card } from "@/components/ui/card";\nexport default function Page() {\n  return <Card>Tasks</Card>;\n}\n');
  const map = { canvas: "tasks", title: "Tasks", questions: [{ id: "start", surface: "The Tasks Page", today: { route: "/" }, states: [{ id: "default", label: "Listed" }] }] };
  const option = (label, body) =>
    `import { Card } from "@/components/ui/card";\nexport const option = { label: "${label}", note: "A note" };\nexport const states = {\n  default: () => <Card>${body}</Card>,\n};\n`;
  write(root, "design-canvas/project/explore/tasks/start/1-header.tsx", option("Header", "Tasks"));
  write(root, "design-canvas/project/explore/tasks/start/2-inline.tsx", option("Inline", "<button>Add</button>"));
  const canvasDir = path.join(root, "design-canvas");
  const whole = await lintCanvas({ root, canvasDir, slug: "tasks", map });
  assert.ok(!whole.problems.some((one) => /typescript/i.test(one)), "the option check needs TypeScript, which the skill installs");
  assert.ok(whole.problems.some((one) => one.includes("2-inline.tsx")), whole.problems.join("\n"));
  const first = await lintCanvas({ root, canvasDir, slug: "tasks", map, direction: "1-header" });
  assert.deepEqual(first.problems, []);
  assert.deepEqual(first.options.map((one) => one.id), ["1-header"]);
  const second = await lintCanvas({ root, canvasDir, slug: "tasks", map, direction: "2-inline" });
  assert.ok(second.problems.length > 0 && second.problems.every((one) => one.includes("2-inline.tsx")), second.problems.join("\n"));
  const none = await lintCanvas({ root, canvasDir, slug: "tasks", map, direction: "3-nothing" });
  assert.match(none.problems[0], /^the direction 3-nothing has no option file in the tasks map yet/);
});

test("the command line refuses a missing direction", () => {
  const out = spawnSync(process.execPath, [path.join(TOOL, "explore-look.mjs"), "--canvas", "main"], { encoding: "utf8" });
  assert.equal(out.status, 2);
  assert.match(out.stderr, /^explore-look: --canvas <slug> --direction <id>/);
});
