/**
 * Two states of one exploration option drawn as one picture are refused whatever moved between their pictures: a frame declared
 * `animated`, one that failed for never holding still, and one taken again by name are compared apart from where both move on
 * their own (`moves` on the shot), and an option whose states really differ passes (`optionStateLookAlikes`, `sharedMotion`,
 * `sameOutside` in check-canvas.mjs). The byte-hash rule alone (`optionStateRepeats`) lets the same pictures through.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { test } from "node:test";

import { optionPanels, optionStateLookAlikes, optionStateRepeats, sameOutside, sharedMotion, STATE_SPECKS } from "../check-canvas.mjs";
import { PIXEL_TOLERANCE } from "../visual-delta.mjs";
import { NO_SKILL_DEPS, SKILL } from "./skill-tools.mjs";

const STATES = [
  { id: "default", label: "First Item" },
  { id: "photo", label: "Second Item, a Photo" },
  { id: "more", label: "Last Item, Ask for More" },
];

test("sharedMotion leaves out only where both pictures move", () => {
  const spin = { x: 20, y: 20, w: 100, h: 100 };
  assert.deepEqual(sharedMotion([spin], [{ x: 30, y: 30, w: 100, h: 100 }]), [{ x: 20, y: 20, w: 110, h: 110 }]);
  assert.deepEqual(sharedMotion([spin], []), [], "a box only one picture moves in stays compared");
  assert.deepEqual(sharedMotion([spin], [{ x: 200, y: 200, w: 10, h: 10 }]), []);
  assert.deepEqual(sharedMotion(undefined, [spin]), []);
});

test("sameOutside: specks are one picture, a mark is not, the boxes are left out", () => {
  const w = 20;
  const h = 20;
  const blank = () => new Uint8ClampedArray(w * h * 4).fill(255);
  const paint = (data, points) => {
    for (const [x, y] of points) data.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3);
    return data;
  };
  assert.equal(sameOutside(blank(), blank(), w, h, [], PIXEL_TOLERANCE, STATE_SPECKS), true);
  assert.equal(sameOutside(blank(), paint(blank(), [[2, 2], [10, 15]]), w, h, [], PIXEL_TOLERANCE, STATE_SPECKS), true, "lone pixels are specks");
  const mark = Array.from({ length: 8 }, (_, at) => [4 + at, 6]);
  assert.equal(sameOutside(blank(), paint(blank(), mark), w, h, [], PIXEL_TOLERANCE, STATE_SPECKS), false, "a line of 8 pixels is a mark");
  assert.equal(sameOutside(blank(), paint(blank(), mark), w, h, [{ x: 3, y: 5, w: 10, h: 3 }], PIXEL_TOLERANCE, STATE_SPECKS), true, "inside a box both move in");
});

test("optionPanels carries where a moving picture moves, and nothing for a still one", () => {
  const maps = new Map([["lab", { questions: [{ id: "gallery", states: STATES }] }]]);
  const route = (state) => `/share/1?explore=lab/gallery/1-spin&state=${state}`;
  const built = optionPanels({
    maps,
    screens: [{ id: "a", route: route("default") }, { id: "b", route: route("photo") }],
    shots: [
      { screenId: "a", file: "a.webp", hash: "1", stable: false, animated: true, moves: [{ x: 1, y: 2, w: 3, h: 4 }] },
      { screenId: "b", file: "b.webp", hash: "2", stable: true },
    ],
  });
  const [a, b] = built[0].frames;
  assert.deepEqual(a.moves, [{ x: 1, y: 2, w: 3, h: 4 }]);
  assert.equal(a.moved, true);
  assert.equal("moved" in b || "moves" in b, false);
});

test("one option's states drawn as one page are refused whatever moved, a real state passes", { skip: NO_SKILL_DEPS }, async () => {
  const { chromium } = createRequire(path.join(SKILL, "package.json"))("playwright");
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 400, height: 600 } });
    const shoot = async (html) => {
      const page = await context.newPage();
      await page.setContent(`<body style="margin:0;background:#fff;font:16px sans-serif">${html}</body>`);
      const cdp = await context.newCDPSession(page);
      const { data } = await cdp.send("Page.captureScreenshot", { format: "webp", quality: 92 });
      await page.close();
      return Buffer.from(data, "base64");
    };
    /* A product page whose media turns on its own (a 360 view): `angle` is where the turn was when the picture was taken. */
    const MEDIA = { x: 20, y: 20, w: 300, h: 300 };
    const page = ({ angle = 0, slide = 1, still = false, dot = 0 }) =>
      `<div style="position:absolute;left:20px;top:20px;width:300px;height:300px;background:#111;overflow:hidden">` +
      (still
        ? `<div style="position:absolute;left:60px;top:60px;width:180px;height:180px;background:#c84;border-radius:20px"></div>`
        : `<div style="position:absolute;left:90px;top:90px;width:120px;height:120px;background:linear-gradient(90deg,#eee,#555);transform:rotate(${angle}deg)"></div>`) +
      `</div>` +
      `<div style="position:absolute;left:20px;top:330px;display:flex;gap:6px">${[0, 1, 2].map((at) => `<i style="display:block;width:40px;height:4px;background:${at === dot ? "#000" : "#ccc"}"></i>`).join("")}</div>` +
      `<p style="position:absolute;left:20px;top:360px;margin:0">Slide ${slide} of 7 · Pearl ring</p>`;
    const pictures = new Map();
    const frame = async (id, option, state, html, extra = {}) => {
      pictures.set(id, await shoot(html));
      return { id, option, state, hash: id, file: `${id}.webp`, ...extra };
    };
    const moving = { moved: true, moves: [MEDIA] };
    const frames = [
      /* Every state draws the first slide: declared animated, failed for never holding still, and taken again by name. */
      await frame("g-1-spin", "1-spin", "default", page({ angle: 10 }), moving),
      await frame("g-1-spin-photo", "1-spin", "photo", page({ angle: 55 }), moving),
      await frame("g-1-spin-more", "1-spin", "more", page({ angle: 80 }), moving),
      /* The same, its pictures taken before the capture recorded where a picture moves. */
      await frame("g-2-old", "2-old", "default", page({ angle: 15 }), { moved: true }),
      await frame("g-2-old-photo", "2-old", "photo", page({ angle: 70 }), { moved: true }),
      /* Real states: a still second slide, its dot and its count; the last slide turns again, its dot and count moved on. */
      await frame("g-3-real", "3-real", "default", page({ angle: 20 }), moving),
      await frame("g-3-real-photo", "3-real", "photo", page({ still: true, slide: 2, dot: 1 })),
      await frame("g-3-real-more", "3-real", "more", page({ angle: 65, slide: 7, dot: 2 }), moving),
    ];
    const panels = [{ id: "gallery", states: STATES, frames }];

    /* Before: the byte rule sees eight different pictures. */
    assert.deepEqual(optionStateRepeats(panels), [], "the hash rule alone lets every option through");

    const { problems, retake } = await optionStateLookAlikes({ context, panels, picture: (one) => pictures.get(one.id), canvas: "lab" });
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.equal(
      problems[0],
      'gallery: option 1-spin draws one picture in the states "First Item" and "Second Item, a Photo" and "Last Item, Ask for More" ' +
        "(g-1-spin, g-1-spin-photo, g-1-spin-more), so the state the map names is not shown: make each state draw what it stands for",
    );
    assert.ok(!problems.some((one) => one.includes("3-real")), "an option whose states differ passes");
    assert.equal(retake.length, 1, retake.join("\n"));
    assert.match(retake[0], /^gallery: in option 2-old, g-2-old, g-2-old-photo moved while they were photographed and no record says where/);
    assert.match(retake[0], /--canvas lab --only g-2-old,g-2-old-photo/);

    /* Taken again by name, with where they move recorded, the old option is refused like the first. */
    const recorded = panels.map((panel) => ({ ...panel, frames: panel.frames.map((one) => (one.option === "2-old" ? { ...one, moves: [MEDIA] } : one)) }));
    const again = await optionStateLookAlikes({ context, panels: recorded, picture: (one) => pictures.get(one.id), canvas: "lab" });
    assert.deepEqual(again.retake, []);
    assert.ok(again.problems.some((one) => one.startsWith('gallery: option 2-old draws one picture in the states "First Item" and "Second Item, a Photo"')), again.problems.join("\n"));

    /* A picture that moved can never count as different by moving: the same option with no motion recorded anywhere and
       pictures byte-identical is refused by the byte rule too. */
    const same = await optionStateLookAlikes({
      context,
      panels: [{ id: "gallery", states: STATES, frames: [{ id: "x", option: "9", state: "default", hash: "h" }, { id: "y", option: "9", state: "more", hash: "h" }] }],
      picture: () => null,
      canvas: "lab",
    });
    assert.equal(same.problems.length, 1);
  } finally {
    await browser.close();
  }
});
