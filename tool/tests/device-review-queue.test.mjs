/**
 * A device capture queues new and changed frames for review the way the web capture does (`nextWaiting` in new-frames.mjs): a
 * frame the canvas never had a picture of is new, a frame whose product code moved under it and whose picture changed is changed,
 * nothing is queued before the reviewer's first visit, a frame with notes of its own is reviewed through them, and one change that
 * reaches more than SHARED_FRAMES frames is marked once, with its line. No device: a fake app and a phone whose pictures follow it.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

import { captureDevice } from "../capture-device.mjs";
import { createFakeDriver, fakeClock } from "../drivers/fake.mjs";
import { coreFile } from "../project-root.mjs";

const { commentPaths, readCommentFile, writeCommentFile } = await import(pathToFileURL(coreFile("comment-file.mjs")).href);

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const node = (id, role, label) => ({ id, tag: null, role, label, value: null, hint: null, box: { x: 16, y: 60, w: 300, h: 40 }, actions: [], enabled: true, selected: false, focused: false, surface: null });
const page = (route, words) => ({ route, surfaces: [], nodes: [node("h", "heading", words)] });

/** A project of `ids` frames, each drawn by its own file and the shared `ui/card.tsx`. */
function project(ids) {
  const root = mkdtempSync(path.join(tmpdir(), "device-queue-"));
  made.push(root);
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  put("package.json", JSON.stringify({ name: "studio", private: true, dependencies: { expo: "56.0.0", "expo-router": "6.0.0", "react-native": "0.85.0" } }));
  put("design-canvas/settings.json", JSON.stringify({ simulator: { driver: "rn-probe", bundleId: "com.example.studio", settle: 0 } }));
  put("ui/card.tsx", `export const Card = () => null;\n`);
  for (const id of ids) put(`app/${id}.tsx`, `import { Card } from "../ui/card";\nexport default function Page() { return Card(); }\n`);
  const declare = (list, successors = null) =>
    put(
      "design-canvas/project/flows.ts",
      `export const MAIN = { title: "Studio", ${successors ? `successors: ${JSON.stringify(successors)}, ` : ""}flows: [{ id: "pages", title: "Pages", note: "Pages", edges: [], groupedOnly: true, screens: [\n${list
        .map((id) => `  { id: "${id}", label: "${id}", route: "/${id}", device: "phone", source: ["app/${id}.tsx"] },`)
        .join("\n")}\n] }] };\n`,
    );
  declare(ids);
  return { root, canvasDir: path.join(root, "design-canvas"), put, declare };
}

/** Captures the declared frames; each picture is the frame's words and the version of its look. */
async function capture(app, { looks = {}, only = [] } = {}) {
  const ids = JSON.parse(readFileSync(path.join(app.root, "ids.json"), "utf8"));
  const states = Object.fromEntries(ids.map((id) => [id, page(`/${id}`, `The ${id} page`)]));
  const driver = createFakeDriver({ states, routes: Object.fromEntries(ids.map((id) => [`/${id}`, id])), clock: fakeClock() });
  const head = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 30, 0, 0, 0, 60]);
  const phone = {
    platform: "ios",
    label: "the iOS Simulator",
    ready: async () => ({ ok: true, device: { id: "PHONE-1", name: "iPhone", booted: true } }),
    scale: async () => ({ ok: true, scale: 3 }),
    terminate: async () => ({ ok: true }),
    async screenshot(file) {
      const open = driver.calls.filter((one) => one.op === "open").at(-1)?.address?.slice(1) ?? "";
      writeFileSync(file, Buffer.concat([head, Buffer.from(`${open}:${looks[open] ?? 1}`)]));
      return { ok: true, file, w: 30, h: 60 };
    },
  };
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line));
  try {
    const result = await captureDevice({
      root: app.root,
      canvasDir: app.canvasDir,
      slug: "main",
      only,
      device: phone,
      driver,
      clock: fakeClock(),
      log: (line) => lines.push(String(line)),
      platform: "react-native",
      screenCheck: null,
      writePictures: async (from, to, small) => {
        writeFileSync(to, readFileSync(from));
        writeFileSync(small, readFileSync(from));
      },
    });
    return { result, lines };
  } finally {
    console.log = log;
  }
}
const review = (app) => readCommentFile(commentPaths(app.canvasDir, "main"));
const visit = async (app, comments = []) => writeCommentFile(commentPaths(app.canvasDir, "main"), { ...(await review(app)), comments, viewedAt: "2026-11-19T09:00:00.000Z" }, "the reviewer opened the canvas");
const setIds = (app, ids) => {
  writeFileSync(path.join(app.root, "ids.json"), JSON.stringify(ids));
  app.declare(ids);
  for (const id of ids) app.put(`app/${id}.tsx`, readFileSafe(path.join(app.root, "app", `${id}.tsx`)) ?? `import { Card } from "../ui/card";\nexport default function Page() { return Card(); }\n`);
};
const readFileSafe = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

test("a device capture queues a new frame as new and a frame whose code and picture changed as changed, once the reviewer has visited", async () => {
  const app = project(["home", "about"]);
  setIds(app, ["home", "about"]);
  await capture(app);
  assert.equal((await review(app)).waiting, undefined, "nothing queued before the reviewer's first visit");
  await visit(app);
  app.put("app/about.tsx", `import { Card } from "../ui/card";\nexport default function Page() { return Card() ?? "About"; }\n`);
  setIds(app, ["home", "about", "credits"]);
  const { lines } = await capture(app, { looks: { about: 2 } });
  assert.deepEqual((await review(app)).waiting, { about: "changed", credits: "new" });
  assert.ok(lines.some((line) => /frames: 1 new \(credits\), 1 changed \(about\)/.test(line)), lines.join("\n"));
  assert.ok(lines.some((line) => /screens waiting for review: 1 new, 1 changed/.test(line)), lines.join("\n"));
});

test("a picture that moved while its code did not (the clock, data) is not changed; a frame with notes of its own is not marked changed", async () => {
  const app = project(["home", "about"]);
  setIds(app, ["home", "about"]);
  await capture(app);
  await visit(app, [{ id: "c1", screenId: "about", text: "Tighter spacing", kind: "note", createdAt: "2026-11-19T09:01:00.000Z" }]);
  app.put("app/about.tsx", `import { Card } from "../ui/card";\nexport default function Page() { return Card() ?? "About"; }\n`);
  await capture(app, { looks: { home: 2, about: 2 } });
  assert.equal((await review(app)).waiting, undefined, "home moved with no edit; about has its own note");
});

test("one change that reaches many frames is marked once, and the run says how many it reached", async () => {
  const ids = ["a", "b", "c", "d", "e", "f", "g"];
  const app = project(ids);
  setIds(app, ids);
  await capture(app);
  await visit(app);
  app.put("ui/card.tsx", `export const Card = () => "card";\n`);
  const { lines } = await capture(app, { looks: Object.fromEntries(ids.map((id) => [id, 2])) });
  const waiting = (await review(app)).waiting ?? {};
  assert.deepEqual(Object.values(waiting), ["changed"], JSON.stringify(waiting));
  assert.ok(lines.some((line) => /one change \(ui\/card\.tsx\) reaches 7 screens: marked once, on a/.test(line)), lines.join("\n"));
});

/* ------------------------------------------------------------------ notes follow their frame to its successor */

const note = (id, screenId) => ({ id, screenId, text: "Tighter spacing here", kind: "note", createdAt: "2026-11-19T09:01:00.000Z", region: { x: 0.1, y: 0.1, w: 0.2, h: 0.1 } });

test("a device capture moves the notes of a frame that left to the successor the declaration names, as the web capture does", async () => {
  const app = project(["home", "option-a"]);
  setIds(app, ["home", "option-a"]);
  await capture(app);
  await visit(app, [note("c1", "option-a"), note("c2", "option-a")]);
  /* option-a is promoted: it leaves, and its notes go to the frame that replaces it. */
  writeFileSync(path.join(app.root, "ids.json"), JSON.stringify(["home", "chosen"]));
  app.put("app/chosen.tsx", `import { Card } from "../ui/card";\nexport default function Page() { return Card(); }\n`);
  app.declare(["home", "chosen"], { "option-a": "chosen" });
  const { result, lines } = await capture(app);
  assert.equal(result.stopped, false, result.failures.join("\n"));
  const after = await review(app);
  assert.deepEqual(after.comments.map((one) => [one.id, one.screenId]), [["c1", "chosen"], ["c2", "chosen"]]);
  assert.ok(lines.some((line) => /2 comment\(s\) moved to their successor frames: c1 \(option-a → chosen\), c2 \(option-a → chosen\)/.test(line)), lines.join("\n"));
});

test("a frame that left with notes and no successor refuses the device capture before anything opens, naming the frame and the notes", async () => {
  const app = project(["home", "option-b"]);
  setIds(app, ["home", "option-b"]);
  await capture(app);
  await visit(app, [note("c3", "option-b")]);
  writeFileSync(path.join(app.root, "ids.json"), JSON.stringify(["home"]));
  app.declare(["home"]);
  const { result } = await capture(app);
  assert.equal(result.stopped, true);
  assert.match(result.failures[0], /REFUSED.*option-b.*c3/);
  assert.deepEqual((await review(app)).comments.map((one) => one.screenId), ["option-b"], "nothing touched");
});
