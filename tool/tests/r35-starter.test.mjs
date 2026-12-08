/**
 * The starter option file the go writes on a React stack, the save check the hook runs, and the look run's use of what a save
 * proved.
 *
 *   node --test tool/tests/r35-starter.test.mjs
 *
 * What these tests prove, on a small Next-shaped project with fixture fonts, with no browser, no dev server and no network:
 *   - A starter passes the save check as written: its font links (the plan's font, then a saved fallback for the characters it
 *     has not), its font stack in the product's font variable, the product's theme variables under data-look and nothing that
 *     paints or positions, and one render per state with the slot's props.
 *   - A fallback link passes only while the option's font stack sets that family after the plan's font; the go's starter fonts
 *     say what to save when no saved family draws a character the product shows.
 *   - A forbidden form (a style that paints, a font stack without its fallback) is refused at save, in well under a second.
 *   - The look run ends at once, with no browser, while a page still holds its starter, and a file the save check proved is not
 *     read again; its font lines then run on the run that would pass, so the verdict a font fault gives is the same with or
 *     without the skip, and no pass is given while one is left.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { starterFonts, starterFiles, starterLooks, savedFamilies, slotPropNames } from "../explore-brief.mjs";
import { packIconsModule } from "../explore-assets.mjs";
import { lookRun } from "../explore-look.mjs";
import { writeStarters } from "../explore-map.mjs";
import { directionPrecheck, isStarter, lintCanvas, lintOption, projectTypescript, provenAtSave, recordSaveProof, recordStarters, saveCheck } from "../option-lint.mjs";
import { fixtureFont } from "./fixture-font.mjs";
import { scratch, write } from "./explore-start-helpers.mjs";

const LATIN = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const GEORGIAN = "ქართული";

/** A saved font family as assets-check saves it: its folder under public/design-canvas-fonts with one woff2 file and its sheet. */
function saveFamily(root, family, text) {
  const slug = family.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const dir = path.join("public", "design-canvas-fonts", slug);
  write(root, path.join(dir, `${slug}-1.woff2`), "");
  writeFileSync(path.join(root, dir, `${slug}-1.woff2`), fixtureFont(text, { woff2: true }));
  write(
    root,
    path.join(dir, "font.css"),
    `/* design-canvas: ${family} 400, from https://fonts.googleapis.com/css2?family=${family.replace(/ /g, "+")}:wght@400&display=swap */\n` +
      `@font-face { font-family: '${family}'; font-style: normal; font-weight: 400; src: url(./${slug}-1.woff2) format('woff2'); }\n`,
  );
}

/** A Next-shaped project with one page slotted for the exploration `main`, two directions of a new look and saved fonts. */
function project() {
  const root = scratch("r35-starter");
  write(root, "package.json", JSON.stringify({ name: "fixture", dependencies: { next: "15.0.0", react: "19.0.0" } }));
  write(root, "src/app/layout.tsx", `import "./global.css";\nexport default function Layout({ children }) {\n  return <html><body>{children}</body></html>;\n}\n`);
  write(root, "src/app/global.css", ":root {\n  --app-font-family: Inter, sans-serif;\n  --app-fg: #111111;\n  --app-fg-muted: #555555;\n  --app-surface: #ffffff;\n  --app-primary: #0066ff;\n  --app-radius: 8px;\n}\n");
  write(
    root,
    "src/app/page.tsx",
    [
      `import { CanvasSlot } from "../../design-canvas/project/canvas-slot"; // design-canvas:local`,
      `import { List } from "./List";`,
      `export default function Home({ items, sum }) {`,
      `  return (`,
      `    <CanvasSlot name="main/home" props={{ items, total: sum, "data-x": 1 }}>{/* design-canvas:local */}`,
      `    <List items={items} />`,
      `    </CanvasSlot> // design-canvas:local`,
      `  );`,
      `}`,
      ``,
    ].join("\n"),
  );
  write(root, "src/app/List.tsx", `export function List({ items }) {\n  return <ul>{items.map((one) => <li key={one}>{one}</li>)}</ul>;\n}\n`);
  write(root, "design-canvas/shots/home/manifest.json", JSON.stringify({ shots: [{ words: ["Home", "Total 12", GEORGIAN], controls: ["Add"] }] }));
  saveFamily(root, "Plan Sans", LATIN);
  saveFamily(root, "Other Grotesk", `${LATIN}${GEORGIAN}`);
  saveFamily(root, "Noto Sans Georgian", GEORGIAN);
  const ex = "design-canvas/project/explore/main";
  write(
    root,
    `${ex}/map.json`,
    JSON.stringify({
      canvas: "main",
      kind: "new design",
      questions: [{ id: "home", surface: "Home", options: 3, today: { route: "/", steps: [] }, slot: "src/app/page.tsx@<List", states: [{ id: "default", label: "Today" }, { id: "empty", label: "Empty" }] }],
    }),
  );
  const look = (font) => ({ case: "new look", font, icons: "Fixture Icons", illustrations: "none", color: "a cool ground" });
  write(
    root,
    `${ex}/directions.json`,
    JSON.stringify({
      directions: [
        { id: "1-ledger", label: "Items as a dense table", note: "Every item as one line", lookName: "ledger", look: look("Plan Sans 400, from Google Fonts"), pages: { home: {} } },
        { id: "2-cards", label: "Big tiles two across", note: "Big tiles", look: look("Other Grotesk 400, from Google Fonts"), pages: { home: {} } },
      ],
    }),
  );
  write(root, "design-canvas/project/explore/pack-icons.tsx", packIconsModule({}));
  const canvasDir = path.join(root, "design-canvas");
  const map = JSON.parse(readFileSync(path.join(root, ex, "map.json"), "utf8"));
  const directions = JSON.parse(readFileSync(path.join(root, ex, "directions.json"), "utf8")).directions;
  return { root, canvasDir, map, directions, question: map.questions[0], file: path.join(root, ex, "home", "1-ledger.tsx") };
}

async function starters(fixture) {
  const looks = await starterLooks({ root: fixture.root, directions: fixture.directions });
  const files = starterFiles({ root: fixture.root, canvasDir: fixture.canvasDir, slug: "main", map: fixture.map, directions: fixture.directions, looks: looks.looks, packIcons: true });
  return { looks, files };
}

test("a starter passes the save check as written: the plan's font, its fallback, the product's theme under data-look, the slot's props", async () => {
  const fixture = project();
  const { looks, files } = await starters(fixture);
  assert.deepEqual(looks.problems, []);
  assert.deepEqual(looks.looks["1-ledger"].fonts.stack, ["Plan Sans", "Noto Sans Georgian"], "the saved family that draws what the plan's font has not");
  assert.deepEqual(looks.looks["2-cards"].fonts.stack, ["Other Grotesk"], "a font that draws every character needs no fallback");
  assert.ok(!looks.looks["1-ledger"].fonts.stack.includes("Other Grotesk"), "another direction's own font is never a fallback");
  assert.deepEqual(slotPropNames({ root: fixture.root, slug: "main", question: fixture.question }), ["items", "total", "data-x"]);
  const text = files.find((one) => one.direction === "1-ledger").text;
  assert.match(text, /<link rel="stylesheet" href="\/design-canvas-fonts\/plan-sans\/font\.css" \/>\n\s*<link rel="stylesheet" href="\/design-canvas-fonts\/noto-sans-georgian\/font\.css" \/>/);
  assert.match(text, /"--app-font-family": '"Plan Sans", "Noto Sans Georgian", sans-serif',/);
  assert.match(text, /data-look="ledger"/);
  assert.match(text, /type Props = \{ items\?: any; total\?: any; "data-x"\?: any; \};/);
  assert.match(text, /\n {2}default: \(props: Props\) => <Page \{\.\.\.props\} \/>,\n\};/, "one render, the page's first state, in a first round");
  const style = /style=\{\n\s*\{\n([\s\S]*?)\n\s*\} as CSSProperties/.exec(text)[1];
  const keys = [...style.matchAll(/^\s*"([^"]+)":/gm)].map((one) => one[1]);
  assert.ok(keys.length >= 6 && keys.every((one) => one.startsWith("--")), `only custom properties are set: ${keys.join(", ")}`);
  for (const name of ["--app-fg", "--app-fg-muted", "--app-surface", "--app-primary", "--app-radius"]) assert.ok(keys.includes(name), `the product's ${name} is listed for the look`);

  const ts = projectTypescript(fixture.root);
  for (const one of files) {
    const checked = await saveCheck({ ts, root: fixture.root, file: one.file, text: one.text, question: fixture.question, inScreen: true });
    assert.deepEqual(checked.problems, [], `${one.direction} passes the save check as written`);
  }
});

test("a fallback link passes only behind the plan's font, and the go names what to save when no saved family draws a character", async () => {
  const fixture = project();
  const { files } = await starters(fixture);
  const text = files.find((one) => one.direction === "1-ledger").text;
  const ts = projectTypescript(fixture.root);
  const loose = text.replace(/"--app-font-family": [^\n]+\n/, "");
  const lint = lintOption({ ts, root: fixture.root, file: fixture.file, text: loose, question: fixture.question, words: "", inScreen: true });
  assert.ok(
    lint.problems.some((one) => /noto-sans-georgian|a stylesheet link that is not the plan's font/.test(one)),
    `a saved family no stack sets after the plan's font is no fallback: ${lint.problems.join(" | ")}`,
  );
  const alone = await starterFonts({ root: fixture.root, look: fixture.directions[0].look, saved: (await savedFamilies(fixture.root)).filter((one) => one.slug !== "noto-sans-georgian"), chars: new Map([...GEORGIAN].map((one) => [one.codePointAt(0), GEORGIAN])), others: ["other-grotesk"] });
  assert.match(alone.problem, /^Plan Sans has no .*no font saved in the project draws them: save a fallback with .*assets-check\.mjs --font "Plan Sans:<the plan's weights>" --fallback "Noto Sans Georgian:<the plan's weights>"$/);
});

test("a forbidden form is refused at save, in well under a second", async () => {
  const fixture = project();
  const { files } = await starters(fixture);
  const text = files.find((one) => one.direction === "1-ledger").text;
  const ts = projectTypescript(fixture.root);
  /* Warm, as the hook's process is once it has loaded the check: the first read of the product's files is part of every run. */
  await saveCheck({ ts, root: fixture.root, file: fixture.file, text, question: fixture.question, inScreen: true });
  const painted = text.replace("    </div>\n  );", `      <p style={{ color: "red" }}>Total</p>\n    </div>\n  );`);
  const noFallback = text.replace(`, "Noto Sans Georgian", sans-serif`, ", sans-serif");
  for (const [what, bad, line] of [
    ["a style that paints", painted, /a style that positions or paints \(color\)/],
    ["a font stack that drops its fallback", noFallback, /font: Plan Sans has no ქ \(U\+10E5\)/],
  ]) {
    const began = performance.now();
    const checked = await saveCheck({ ts, root: fixture.root, file: fixture.file, text: bad, question: fixture.question, inScreen: true });
    const took = performance.now() - began;
    assert.ok(checked.problems.some((one) => line.test(one)), `${what} is refused at save: ${checked.problems.join(" | ")}`);
    assert.ok(took < 1000, `${what} is said in ${Math.round(took)} ms`);
  }
});

test("the look run ends at once on a starter, skips what the save proved, and gives the same verdict on a font fault", async () => {
  const fixture = project();
  const { root, canvasDir, map } = fixture;
  const { files } = await starters(fixture);
  for (const one of files) write(root, path.relative(root, one.file), one.text);
  recordStarters({ root, canvasDir, slug: "main", files });
  assert.ok(isStarter({ root, canvasDir, slug: "main", file: fixture.file }));

  /* A page still holding its starter: LOOK FAIL before anything is built, photographed or measured. */
  const nothingRuns = async (command, args) => {
    throw new Error(`nothing runs before the save check passes: ${path.basename(args?.[0] ?? command)}`);
  };
  const said = [];
  const early = await lookRun({ root, canvasDir, slug: "main", id: "1-ledger", run: nothingRuns, say: (line) => said.push(line), ready: () => true, record: { read: () => null, write: () => undefined } });
  assert.equal(early.code, 1);
  assert.match(early.fixes[0], /^save: design-canvas\/project\/explore\/main\/home\/1-ledger\.tsx is still the starter the go wrote: design Home inside it/);
  const round = await lintCanvas({ root, canvasDir, slug: "main", map, adapter: null, direction: "1-ledger" });
  assert.ok(round.problems.some((one) => /1-ledger\.tsx is still the starter the go wrote/.test(one)), "the round's own check refuses an untouched starter too");

  /* The page designed and saved: the save check proves it, and the look run reads it no more. */
  const designed = files[0].text.replace("    </div>\n  );", "      <h1>Items</h1>\n    </div>\n  );");
  writeFileSync(fixture.file, designed);
  await recordSaveProof({ root, canvasDir, slug: "main", file: fixture.file, text: designed, question: fixture.question });
  assert.ok(await provenAtSave({ root, canvasDir, slug: "main", file: fixture.file, question: fixture.question }));
  const pre = await directionPrecheck({ root, canvasDir, slug: "main", id: "1-ledger", map });
  assert.deepEqual(pre, { lines: [], checked: 0, proven: 1, total: 1 });

  /* The same direction with a font fault, looked at twice with and twice without the save's proof. */
  const clean = { "craft-check.mjs": { code: 0, stdout: "CRAFT PASS (1 screen(s) measured; 0 note(s))\n", stderr: "" } };
  const verdicts = async (proved, fontLines) => {
    let before = null;
    const out = [];
    for (const shot of ["a", "b"]) {
      const calls = [];
      const result = await lookRun({
        root,
        canvasDir,
        slug: "main",
        id: "1-ledger",
        ready: () => true,
        say: () => undefined,
        tool: (name) => `/skill/tool/${name}`,
        pictures: () => [`${canvasDir}/evidence/main/built/1-ledger/home.png`],
        hashes: () => ({ "home.png": shot }),
        compare: () => true,
        record: { read: () => before, write: (value) => (before = value), copy: () => null },
        foundation: async () => [],
        drawn: async () => [],
        world: async () => ({ fixes: [], said: [], notes: [] }),
        save: async () => "",
        glyphs: async () => {
          calls.push("glyphs");
          return fontLines;
        },
        precheck: async () => (proved ? { lines: [], checked: 0, proven: 1, total: 1 } : { lines: [], checked: 0, proven: 0, total: 0 }),
        passed: () => undefined,
        run: async (command, args) => {
          calls.push(path.basename(args[0]));
          return clean[path.basename(args[0])] ?? { code: 0, stdout: "", stderr: "" };
        },
      });
      out.push({ last: result.last, glyphs: calls.filter((one) => one === "glyphs").length });
    }
    return out;
  };
  const fault = ["Plan Sans has no ქ (U+10E5), which the product shows (\"ქართული\"): pick a font that has it, or name a fallback the look sets for that sign only"];
  const withProof = await verdicts(true, fault);
  const without = await verdicts(false, fault);
  assert.equal(withProof.at(-1).last, "LOOK FAIL (1-ledger: 1 line(s) to fix)", "the font line still fails the run that would pass");
  assert.equal(without.at(-1).last, withProof.at(-1).last, "the same final verdict with or without the skip");
  assert.ok(![...withProof, ...without].some((one) => /LOOK PASS/.test(one.last)), "no pass while a font line is left");
  assert.equal(withProof[0].glyphs, 0, "a run that cannot pass does not read the fonts the save proved");
  assert.deepEqual((await verdicts(true, [])).map((one) => one.last), (await verdicts(false, [])).map((one) => one.last), "a clean direction passes on the same run either way");
});

test("the go writes each starter once, renews one nobody changed, and never writes over a design", async () => {
  const fixture = project();
  const { root, canvasDir, map, directions } = fixture;
  const { looks } = await starters(fixture);
  const said = [];
  const log = console.log;
  console.log = (line) => said.push(String(line));
  try {
    await writeStarters({ root, canvasDir, slug: "main", map, directions, looks: looks.looks });
    const other = path.join(path.dirname(fixture.file), "2-cards.tsx");
    assert.ok(isStarter({ root, canvasDir, slug: "main", file: fixture.file }) && isStarter({ root, canvasDir, slug: "main", file: other }));
    writeFileSync(other, `${readFileSync(other, "utf8")}// designed\n`);
    const renamed = directions.map((one) => (one.id === "1-ledger" ? { ...one, note: "Every item as one dense line" } : one));
    await writeStarters({ root, canvasDir, slug: "main", map, directions: renamed, looks: looks.looks });
    assert.match(readFileSync(fixture.file, "utf8"), /note: "Every item as one dense line"/, "an untouched starter follows the plan");
    assert.match(readFileSync(other, "utf8"), /\/\/ designed\n$/, "a page with a design in it is kept");
    assert.ok(said.some((one) => /^kept design-canvas\/project\/explore\/main\/home\/2-cards\.tsx: it holds a design already/.test(one)));
  } finally {
    console.log = log;
  }
});
