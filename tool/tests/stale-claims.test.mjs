/**
 * Tests for stale claims: a frame whose sources changed since its picture has its claims judged against its own current strings
 * (the files its capture stamp reaches, the locale strings those files use, its network answers and steps), not against what the
 * last capture proved, and not against copy that is still somewhere in the project but no longer reached by the frame's code. The
 * preflight lists every stale claim of those frames at once, in seconds; its live pass opens those frames before any other and
 * stops after them; `explore-map --retire` lists the canvas's own frames left with stale claims.
 *
 *   node --test tool/tests/stale-claims.test.mjs
 *
 * The fixture is a small project whose stamps are built the way `capture.mjs` builds them, then edited the way an exploration's
 * work edits the app: a button relabelled, a sentence moved to another locale key, a line taken out. No browser and no server.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { filesReachedFrom } from "../closure.mjs";
import { joinExploration, OPTION_REGISTRY } from "../explore-map.mjs";
import { codeHash, globalInputs, liveTiers, provenNow, readMemory, rememberProof, saveMemory } from "../live-pass.mjs";
import { PINS_FILE } from "../pin-stamp.mjs";
import { closestString, loadProjectTexts, OPTION_REGISTRY_FILE, staleClaims } from "../preflight-rules.mjs";
import { declStamp, fileStamp } from "../recapture.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};

const LOCALE = {
  product: {
    copy: {
      title: "Copy to other products",
      intro_other: "{{count}} details differ on the other products",
      introHifi: "Tick what to copy",
    },
    old: { note: "Its stock stays as it is" },
  },
};
const DIALOG_BEFORE = `import { t } from "../lib/i18n";
export function CopyDialog({ count }: { count: number }) {
  return (
    <div>
      <h2>{t("product.copy.title")}</h2>
      <p>{t("product.copy.intro", { count })}</p>
      <p>{t("product.old.note")}</p>
      <button>Copy Details</button>
    </div>
  );
}
`;
/* The exploration's work: the button relabelled, the intro moved to another key, the stock line taken out. The old intro and
   the stock line stay in the locale file, unused, as they do in a real project. */
const DIALOG_AFTER = `import { t } from "../lib/i18n";
export function CopyDialog({ count }: { count: number }) {
  return (
    <div>
      <h2>{t("product.copy.title")}</h2>
      <p>{t("product.copy.introHifi", { count })}</p>
      <button>Copy Selected Details</button>
    </div>
  );
}
`;
const SCREENS = [
  {
    id: "copy",
    label: "Copy Details",
    route: "/details",
    source: ["app/details/page.tsx"],
    expect: ["Copy to other products", "3 details differ on the other products", "Its stock stays as it is", "Copy Details"],
  },
  /* Data the app fetches: in no file, proved only by its capture, and its sources never change here. */
  { id: "other", label: "Other", route: "/other", source: ["app/other/page.tsx"], expect: ["Jane Cooper"] },
];
const canvasFile = (screens) =>
  `export const MainCanvas = { title: "Main", flows: [{ id: "product", title: "Product", screens: ${JSON.stringify(screens)}, edges: [] }] };\n`;

/** The declaration in the served shape, as the preflight and the capture read it. */
const dump = (root) => {
  const run = spawnSync(process.execPath, [path.join(TOOL, "dump-screens.mjs"), "--canvas", "main", "--project", root], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
};

/** A shot as `capture.mjs` writes it: every file the frame's sources reach, hashed, its declaration stamp, every claim met. */
const shotOf = (root, screen, declaration) => ({
  screenId: screen.id,
  capturedAt: "2026-11-10T10:00:00Z",
  hash: `h-${screen.id}`,
  claims: (screen.expect ?? []).map((claim) => ({ claim, met: true })),
  stamp: {
    decl: declStamp(screen, declaration),
    sources: Object.fromEntries(
      filesReachedFrom([...(screen.source ?? []), ...globalInputs(root)], root, { stopAt: [PINS_FILE, OPTION_REGISTRY] })
        .filter((rel) => !rel.startsWith("design-canvas/core/"))
        .map((rel) => [rel, fileStamp(root, rel)]),
    ),
  },
});

/** The fixture project, captured: every claim was on the page when its picture was taken. */
function captured({ screens = SCREENS } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "canvas-stale-claims-"));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "stale", private: true }));
  write(root, "messages/en.json", JSON.stringify(LOCALE, null, 2));
  write(root, "lib/i18n.ts", "export const t = (key: string, _values?: object) => key;\n");
  write(root, "components/copy-dialog.tsx", DIALOG_BEFORE);
  write(root, "app/details/page.tsx", 'import { CopyDialog } from "../../components/copy-dialog";\nexport default () => <CopyDialog count={3} />;\n');
  write(root, "app/other/page.tsx", "export default ({ data }: { data: { name: string } }) => <p>{data.name}</p>;\n");
  write(root, "app/globals.css", "body { margin: 0; }\n");
  write(root, "design-canvas/settings.json", JSON.stringify({ locales: ["messages/en.json"] }));
  /* The Design System tab is on hold, so its absence is no problem in these runs. */
  write(root, "design-canvas/project/system-later.txt", "later\n");
  write(root, "design-canvas/project/canvases/main.ts", canvasFile(screens));
  write(root, "design-canvas/project/flows.ts", 'import { MainCanvas } from "./canvases/main";\n\nexport const CANVASES = {\n  main: MainCanvas,\n};\n');
  const declaration = dump(root);
  write(root, "design-canvas/shots/main/manifest.json", JSON.stringify({ shots: declaration.screens.map((screen) => shotOf(root, screen, declaration)) }, null, 2));
  return root;
}

const preflight = (root, args = []) =>
  spawnSync(process.execPath, [path.join(TOOL, "preflight.mjs"), "--canvas", "main", ...args, "--project", root], { encoding: "utf8", timeout: 60_000 });

/** The judge as the preflight calls it, on the fixture as it is on disk now. */
const judge = (root, memory = null) => {
  const declaration = dump(root);
  const shots = JSON.parse(readFileSync(path.join(root, "design-canvas/shots/main/manifest.json"), "utf8")).shots;
  const texts = loadProjectTexts(root, [path.join(root, "messages/en.json")]);
  return staleClaims({ root, screens: declaration.screens, declaration, shots, texts, memory, hashOf: (rel) => fileStamp(root, rel) });
};

test("the cause: a claim whose copy changed after its capture passes the static check, proved by that capture or by copy left elsewhere", () => {
  const root = captured();
  write(root, "components/copy-dialog.tsx", DIALOG_AFTER);
  const run = preflight(root);
  const out = run.stdout + run.stderr;
  /* "Copy Details" is now in no file: only the old capture's proof kept it. The intro and the stock line are still in the locale
     file, which the project-wide search reads, though the frame's code no longer uses either key. */
  assert.equal(run.status, 1, out);
  assert.match(out, /PREFLIGHT FAIL/, out);
  assert.match(out, /copy: "Copy Details" is in none of its current strings, and its sources changed since its picture \(closest current string: "Copy Selected Details"\)/, out);
  assert.match(out, /copy: "3 details differ on the other products" is in none of its current strings, and its sources changed since its picture; the text is still in messages\/en\.json, which its code no longer reaches/, out);
  assert.match(out, /copy: "Its stock stays as it is" is in none of its current strings, and its sources changed since its picture; the text is still in messages\/en\.json, which its code no longer reaches/, out);
  /* Every stale claim of the frame at once, and nothing else: the copy still used and the unchanged frame's data pass. */
  assert.match(out, /claims \.+ 3 problem\(s\)/, out);
  assert.doesNotMatch(out, /"Copy to other products" is in none/, out);
  assert.doesNotMatch(out, /Jane Cooper/, out);
});

test("nothing changed: no frame is judged, the run passes, and the live pass keeps one batch in declared order", () => {
  const root = captured();
  const found = judge(root);
  assert.equal(found.changed.size, 0);
  assert.deepEqual(found.stale, []);
  const run = preflight(root);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /PREFLIGHT PASS/);
  assert.doesNotMatch(run.stdout, /stale claims/);
  const targets = [{ id: "a" }, { id: "b" }, { id: "c" }];
  assert.deepEqual(liveTiers(targets, {}), [targets]);
});

test("a stylesheet edit judges no claim: copy lives in code and locale files, not in a stylesheet", () => {
  const root = captured();
  write(root, "app/globals.css", "body { margin: 0; padding: 0; }\n");
  const found = judge(root);
  assert.equal(found.changed.size, 0, [...found.changed.keys()].join(", "));
  assert.equal(preflight(root).status, 0);
});

test("a changed frame keeps every claim its own current strings hold: a used locale key, a source template, a network answer", () => {
  const screens = [
    {
      id: "copy",
      label: "Copy Details",
      route: "/details",
      source: ["app/details/page.tsx"],
      network: [{ answer: "ProductList", data: { products: [{ name: "Spiral dangle" }] } }],
      expect: ["Copy to other products", "Tick what to copy", "Spiral dangle", "Changes ER-2207-4"],
    },
  ];
  const root = captured({ screens });
  write(root, "components/copy-dialog.tsx", `${DIALOG_AFTER}export const Changes = ({ list }: { list: string }) => <p>Changes {list}</p>;\n`);
  const found = judge(root);
  assert.deepEqual([...found.changed.keys()], ["copy"]);
  assert.deepEqual(found.stale, []);
});

test("a template the code still uses never stands for a whole stale sentence: its placeholders hold data, not most of the claim", () => {
  const screens = [{ id: "copy", label: "Copy Details", route: "/details", source: ["app/details/page.tsx"], expect: ["4 products", "3 details differ on the other products"] }];
  const root = captured({ screens });
  write(root, "messages/en.json", JSON.stringify({ ...LOCALE, product: { ...LOCALE.product, count: "{{count}} products" } }, null, 2));
  write(root, "components/copy-dialog.tsx", DIALOG_AFTER.replace("<button>", '<p>{t("product.count", { count })}</p>\n      <button>'));
  const found = judge(root);
  assert.deepEqual(found.stale.map((one) => one.claim), ["3 details differ on the other products"]);
});

test("a claim the live pass read on the frame's current code is proved, so a static run after it does not flag it again", () => {
  const screens = [{ id: "copy", label: "Copy Details", route: "/details", source: ["app/details/page.tsx"], expect: ["Jane Cooper"] }];
  const root = captured({ screens });
  write(root, "components/copy-dialog.tsx", DIALOG_AFTER);
  assert.deepEqual(judge(root).stale.map((one) => one.claim), ["Jane Cooper"]);
  /* In no file and near no string: copy that is gone or data the app fetches. A run that opens no page says so and names the
     live check, instead of failing on what may be data. */
  const before = preflight(root);
  assert.equal(before.status, 0, before.stdout + before.stderr);
  assert.match(before.stdout, /1 claim\(s\) of frames whose sources changed are in no file the app ships, .*copy: "Jane Cooper"\. `--live --only copy` reads the pages and decides/);
  /* The live pass opened the frame on the edited code and read the claim: data the app fetches. */
  const canvasDir = path.join(root, "design-canvas");
  const files = filesReachedFrom(["app/details/page.tsx", ...globalInputs(root)], root, { stopAt: [PINS_FILE, OPTION_REGISTRY] });
  const hashOf = (rel) => fileStamp(root, rel);
  const memory = readMemory(canvasDir, "main");
  rememberProof(memory, "copy", { inputs: "i", files, code: codeHash(files, hashOf), claims: ["Jane Cooper"] });
  saveMemory(canvasDir, "main", memory, new Set(["copy"]));
  assert.equal(provenNow(readMemory(canvasDir, "main"), "copy", "Jane Cooper", hashOf), true);
  assert.deepEqual(judge(root, readMemory(canvasDir, "main")).stale, []);
  assert.equal(preflight(root).status, 0);
  /* Another edit after that proof: the claim is judged again. */
  write(root, "components/copy-dialog.tsx", `${DIALOG_AFTER}\n// edited again\n`);
  assert.equal(provenNow(readMemory(canvasDir, "main"), "copy", "Jane Cooper", hashOf), false);
});

test("the live pass opens the frames with stale claims first, then the other changed frames, then the rest", () => {
  const targets = ["a", "b", "c", "d", "e"].map((id) => ({ id }));
  const tiers = liveTiers(targets, { suspects: new Set(["d"]), changed: new Set(["b", "d"]) });
  assert.deepEqual(tiers.map((tier) => tier.map((one) => one.id)), [["d"], ["b"], ["a", "c", "e"]]);
  /* The preflight runs the tiers in order and stops after the first one with a problem. */
  const source = readFileSync(path.join(TOOL, "preflight.mjs"), "utf8");
  assert.match(source, /liveTiers\(targets, \{ suspects: /);
  assert.match(source, /if \(problems\.live\.length > 0\) \{/);
});

test("the stale check's walk stops at the same option registry as the capture's", () => {
  assert.equal(OPTION_REGISTRY_FILE, OPTION_REGISTRY);
});

test("the closest current string is the nearest one the frame still has, and none when nothing is near", () => {
  assert.equal(closestString("Copy Details", ["Copy Selected Details", "Cancel", "Tick what to copy"]), "Copy Selected Details");
  assert.equal(closestString("Combine with Style # ER-2210?", ["Combine with Style # {{code}}?", "Edit Style #"]), "Combine with Style # {{code}}?");
  assert.equal(closestString("Jane Cooper", ["Copy Selected Details", "Cancel"]), null);
});

test("--retire lists the canvas's own frames whose claims are in none of their sources' current strings", () => {
  const root = captured();
  const canvasDir = path.join(root, "design-canvas");
  const MAP = {
    canvas: "main",
    title: "Main",
    note: "n",
    questions: [{ id: "copy-button", surface: "The Copy Button", title: "Copy button?", note: "n", options: 1, today: { route: "/details" }, slot: "components/copy-dialog.tsx:8", states: [{ id: "default", label: "Default" }] }],
  };
  write(root, "design-canvas/project/explore/main/map.json", JSON.stringify(MAP));
  write(root, "design-canvas/project/explore/main/copy-button/1-selected.tsx", "export const states = {};\n");
  write(
    root,
    "design-canvas/generated/explore-main.json",
    JSON.stringify({ flows: [], explorations: [{ id: "copy-button", title: "Copy Button", note: "n", screens: [{ id: "copy-button-1-selected", label: "Selected", route: "/details?explore=main/copy-button/1-selected&state=default" }] }] }),
  );
  assert.ok(joinExploration({ canvasDir, slug: "main" }).joined);
  /* The picked design folded into the app: the canvas's own frame now claims copy the app no longer has. */
  write(root, "components/copy-dialog.tsx", DIALOG_AFTER);
  const run = spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "main", "--retire", "--project", root], { encoding: "utf8", timeout: 60_000 });
  const out = run.stdout + run.stderr;
  assert.equal(run.status, 0, out);
  assert.match(out, /main retired/, out);
  assert.match(out, /Stale claims: 3 claim\(s\) on 1 of the canvas's own frame\(s\) are in none of their sources' current strings/, out);
  assert.match(out, /\n {2}- copy: "Copy Details" \(closest current string: "Copy Selected Details"\)/, out);
  assert.match(out, /\n {2}- copy: "Its stock stays as it is" \(still in messages\/en\.json, which its code no longer reaches\)/, out);
  assert.doesNotMatch(out, /Jane Cooper/, out);
});

test("--retire with every claim current says nothing about claims", () => {
  const root = captured();
  const canvasDir = path.join(root, "design-canvas");
  write(root, "design-canvas/project/explore/main/map.json", JSON.stringify({ canvas: "main", title: "Main", note: "n", questions: [] }));
  write(root, "design-canvas/generated/explore-main.json", JSON.stringify({ flows: [], explorations: [] }));
  assert.ok(joinExploration({ canvasDir, slug: "main" }).joined);
  const run = spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "main", "--retire", "--project", root], { encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.doesNotMatch(run.stdout, /Stale claims/);
});
