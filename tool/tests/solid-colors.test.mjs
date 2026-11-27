/**
 * Icons and text are drawn in a solid color: never white or black (or any color) at an alpha, never under an `opacity` below 1.
 * Where strokes of a translucent icon overlap they draw lighter, so the icon comes out uneven, and a translucent label changes
 * with whatever is under it. A lighter or dimmer look is a lighter or darker solid grey of the surface's own hue: what the old
 * mix drew on its surface. The same holds for the fills and borders of controls.
 *
 * This is a source check over everything the skill draws for a person: the canvas page (core/, tool/app/src/), the pages the
 * canvas server writes (tool/server/), the canvas list page (tool/canvas-page.tsx), the review page (tool/review/page.html, which tool/review-build.mjs only fills in) and the
 * stubs a project is given. It refuses, naming file, line and value:
 *   foreground  a `color`, `fill` or `stroke` (Tailwind `text-*`, `fill-*`, `stroke-*`, `placeholder:text-*`, `caret-*`,
 *               `decoration-*`; CSS and style objects; SVG attributes; `fill-opacity` / `stroke-opacity`) with an alpha
 *               between 0 and 1: `/NN`, `hsl(... / a)`, `rgba(...)`, `#RRGGBBAA`, or a constant holding one;
 *   opacity     an `opacity` between 0 and 1 (Tailwind `opacity-NN` with any variant, `disabled:` included; CSS, style
 *               objects, `style.opacity`, keyframes; `.opacity()` / `withOpacity()` in native stubs);
 *   control     a background, border, ring, outline or divider with an alpha between 0 and 1.
 * The allowances, each recognized by what it is (the tests at the end prove each one is narrow):
 *   shadow      a shadow's color is never read: box shadows, `shadow-[...]`, text shadows and drop shadows are depth, not a
 *               color of anything (a status line drawn as a box shadow is outside this check for the same reason);
 *   endpoint    an alpha or an opacity of exactly 0 or 1: the start or the end of a fade (appearing, leaving, a fade between
 *               pictures), or a hidden press area. Only values strictly between 0 and 1 are a look;
 *   scrim       a background with an alpha on a full-cover backdrop (`inset-0` with `fixed` or `absolute` in the same class
 *               list): it dims content that changes under it, which no solid color can stand for;
 *   pulse       an opacity inside a `@keyframes` rule that a looping animation runs (`<name> ... infinite`): a loading
 *               placeholder breathing, on shapes that hold no text or icon;
 *   over-app    a panel the Open replay (tool/server/open-replay.js) draws over the app's own page: a scrim over content that
 *               changes under it; its words are checked like any others;
 *   focus ring  a ring under `focus-visible:` (or `group-focus-visible:`): the keyboard focus, shown only while the keyboard
 *               holds the focus, around a control on whatever it sits on (a bar, a panel, a picture, the white Send pill);
 *   on-picture  a mark drawn on a picture: the comment outline (`Outline` in canvas-comments.tsx: its fade while another
 *               note is open, its tint while it is being drawn; `.region` on the review page), and a press highlight (the
 *               element carrying `data-canvas-origin`): they sit over the picture, which changes under them;
 *   focus-dim   an opacity of the shared focus dim (`DIM`, canvas-edges.tsx) in the form `<test> ? DIM : 1`: while one flow
 *               or press is focused, every other frame, line and highlight fades over the pictures;
 *   picture     an opacity on an element whose only content is a picture (`<img>`): a picture is not an icon or a label;
 *   cover layer a background or an opacity on an empty full-cover layer (a self-closing, aria-hidden element with `inset-0`
 *               and `absolute` or `fixed`): the review mode's veil and the faint fill its backdrop blur needs to be drawn;
 *   step-back   the review mode's `STEPPED_BACK` (canvas-focus.tsx) in the form `<test> ? STEPPED_BACK : 1`: while a new
 *               comment is written on the picture, the column beside it fades, as the focus dim fades the other frames.
 * Nothing else is excused: there is no list of lines.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { describeFinding, drawnFiles, scanSkill, scanSource } from "./solid-colors-scan.mjs";

/* ---------------------------------------------------------------------------------------------------------------------------- */

test("nothing the skill draws uses a translucent icon, label or control, or dims one with opacity", () => {
  const findings = scanSkill();
  assert.deepEqual(findings.map(describeFinding), [], `${findings.length} translucent colors or dimming opacities`);
});

test("the scan reaches every surface the skill draws", () => {
  const files = drawnFiles();
  for (const must of ["core/canvas-view.tsx", "core/icons.tsx", "tool/app/src/main.tsx", "tool/server/open-progress.mjs", "tool/server/open-look.mjs", "tool/review/page.html", "tool/server/open-replay.js", "stubs/web/canvas-page.tsx"])
    assert.ok(files.includes(must), `${must} is scanned`);
});

const scan = (src, file = "fixture.tsx") => scanSource(src, file).map((f) => `${f.line} ${f.rule} ${f.value}`);

describe("the refusals", () => {
  test("a Tailwind foreground at an alpha, with any variant, an arbitrary color or a palette color", () => {
    assert.deepEqual(scan('<p className="text-white/60 hover:text-white/[0.8] placeholder:text-white/40 text-[hsl(0_0%_100%_/_0.55)] stroke-black/50 fill-slate-400/50" />'), [
      "1 foreground text-white/60",
      "1 foreground hover:text-white/[0.8]",
      "1 foreground placeholder:text-white/40",
      "1 foreground text-[hsl(0_0%_100%_/_0.55)]",
      "1 foreground stroke-black/50",
      "1 foreground fill-slate-400/50",
    ]);
  });
  test("solid colors, sizes and full alpha pass", () => {
    assert.deepEqual(scan('<p className="text-white text-[0.75rem] text-[rgb(182_183_183)] text-white/100 fill-current stroke-[hsl(192_4%_64%)]" />'), []);
  });
  test("a color, fill or stroke with an alpha in CSS, a style object, an attribute or through a constant", () => {
    assert.deepEqual(scan('const A = { color: "hsl(0 0% 100% / 0.55)" };\n.x { color: rgba(255, 255, 255, 0.6); }\n<path fill="#ffffff80" stroke={on ? RED : "hsl(0 0% 100% / 0.42)"} />\nconst FAINT = "hsl(0 0% 100% / 0.35)";\nconst B = { color: FAINT };', "fixture.tsx"), [
      "1 foreground color: hsl(0 0% 100% / 0.55)",
      "2 foreground color: rgba(255, 255, 255, 0.6)",
      "3 foreground fill=#ffffff80",
      "3 foreground stroke=hsl(0 0% 100% / 0.42)",
      "5 foreground color: FAINT = hsl(0 0% 100% / 0.35)",
    ]);
  });
  test("an opacity between 0 and 1: a class with any variant, a style, a keyframe, an attribute, a native call", () => {
    assert.deepEqual(scan('<span className="opacity-55 disabled:opacity-40 hover:opacity-[0.8]" />\nconst S = { opacity: 0.4 };\n.btn:disabled { opacity: 0.45; }\n@keyframes canvas-arrive{0%,100%{opacity:.25}45%{opacity:1}}\n<path strokeOpacity={0.8} />\nText("a").opacity(0.5)'), [
      "1 opacity opacity-55",
      "1 opacity disabled:opacity-40",
      "1 opacity hover:opacity-[0.8]",
      "2 opacity opacity: 0.4",
      "3 opacity opacity: 0.45",
      "4 opacity opacity: .25 (in @keyframes canvas-arrive)",
      "5 opacity strokeOpacity: 0.8",
      "6 opacity .opacity(0.5)",
    ]);
  });
  test("a Tailwind arbitrary property holding a translucent color or opacity", () => {
    assert.deepEqual(scan('<i className="[background-image:linear-gradient(hsl(0_0%_100%_/_0.07),hsl(0_0%_100%_/_0.07))] [opacity:0.5] [color:rgb(1_2_3)]" />'), [
      "1 control [background-image:linear-gradient(hsl(0_0%_100%_/_0.07),hsl(0_0%_100%_/_0.07))]",
      "1 control [background-image:linear-gradient(hsl(0_0%_100%_/_0.07),hsl(0_0%_100%_/_0.07))]",
      "1 opacity [opacity:0.5]",
    ]);
  });
  test("a color set through setAttribute or a CSS custom property", () => {
    assert.deepEqual(scan('path.setAttribute("stroke", "hsl(0 0% 100% / 0.42)");\n:root { --edge: rgba(255, 255, 255, 0.14); }\n.sep { background: var(--edge); }\n.f { box-shadow: 0 0 0 2px var(--edge); }', "fixture.html"), [
      "1 foreground stroke=hsl(0 0% 100% / 0.42)",
      "3 control background: --edge = rgba(255, 255, 255, 0.14)",
    ]);
  });
  test("a control's fill, border or ring at an alpha", () => {
    assert.deepEqual(scan('<b className="bg-white/[0.08] hover:bg-white/[0.12] ring-1 ring-white/[0.22] border-white/[0.14] hover:bg-[hsl(0_84.2%_60.2%_/_0.14)]" />\nconst E = { border: "2px dashed hsl(0 0% 100% / 0.28)" };'), [
      "1 control bg-white/[0.08]",
      "1 control hover:bg-white/[0.12]",
      "1 control ring-white/[0.22]",
      "1 control border-white/[0.14]",
      "1 control hover:bg-[hsl(0_84.2%_60.2%_/_0.14)]",
      "2 control border: hsl(0 0% 100% / 0.28)",
    ]);
  });
});

describe("each allowance is narrow", () => {
  test("shadow: a shadow's color is never read, the foreground beside it still is", () => {
    assert.deepEqual(scan('const S = { boxShadow: "0 8px 24px hsl(0 0% 0% / 0.45)", color: "rgba(0,0,0,0.5)" };\n<i className="shadow-[0_4px_16px_rgba(0,0,0,0.04)] text-white/50" />'), [
      "1 foreground color: rgba(0,0,0,0.5)",
      "2 foreground text-white/50",
    ]);
  });
  test("endpoint: 0 and 1 are the ends of a fade, anything between is refused", () => {
    assert.deepEqual(scan('<i className="opacity-0 data-[open=true]:opacity-100 transition-opacity" style={{ opacity: shown ? 1 : 0 }} />\n<i style={{ opacity: shown ? 1 : 0.5 }} />\n<path stroke="transparent" />'), ["2 opacity opacity: 0.5"]);
  });
  test("scrim: only a background on a full-cover backdrop; its text, and a fill that does not cover, are refused", () => {
    assert.deepEqual(scan('<div className="fixed inset-0 bg-[hsl(180_15%_4%_/_0.9)] text-white/70" />\n<div className="absolute right-3 bg-[hsl(180_15%_5.5%_/_0.8)]" />\n<div className="fixed inset-0 ring-white/20" />'), [
      "1 foreground text-white/70",
      "2 control bg-[hsl(180_15%_5.5%_/_0.8)]",
      "3 control ring-white/20",
    ]);
  });
  test("over-app: the replay's panel passes, its translucent words and the same panel elsewhere are refused", () => {
    const css = 'line.style.cssText = "background:rgba(24,24,27,0.92);color:rgba(250,250,250,0.7)";';
    assert.deepEqual(scan(css, "tool/server/open-replay.js"), ["1 foreground color: rgba(250,250,250,0.7)"]);
    assert.deepEqual(scan(css, "core/other.tsx"), ["1 foreground color: rgba(250,250,250,0.7)", "1 control background: rgba(24,24,27,0.92)"]);
  });
  test("focus ring: only a ring under focus-visible; the same ring at rest, or a focus fill, is refused", () => {
    assert.deepEqual(scan('<b className="focus-visible:ring-white/40 group-focus-visible:ring-white/40 ring-white/40 focus-visible:bg-white/40 hover:ring-white/40" />'), [
      "1 control ring-white/40",
      "1 control focus-visible:bg-white/40",
      "1 control hover:ring-white/40",
    ]);
  });
  test("pulse: only inside a keyframe a looping animation runs; the same keyframe run once is refused", () => {
    assert.deepEqual(scan('const K = "@keyframes canvas-pulse{50%{opacity:.5}}@keyframes canvas-blink{50%{opacity:.5}}";\nconst P = { animation: "canvas-pulse 2s ease infinite" };\nconst B = { animation: "canvas-blink 2s ease forwards" };'), ["1 opacity opacity: .5 (in @keyframes canvas-blink)"]);
  });
  test("on-picture: the review page's comment region passes, the same tint on another rule is refused", () => {
    assert.deepEqual(scan('.region.draft { background: rgba(59, 130, 246, 0.12); }\n.banner { background: rgba(59, 130, 246, 0.12); }', "fixture.html"), ["2 control background: rgba(59, 130, 246, 0.12)"]);
  });
  test("on-picture: a press highlight's tint passes, the same tint on another element is refused", () => {
    assert.deepEqual(scan('<div\n  style={{ background: "hsl(262 83% 66% / 0.16)" }}\n  data-canvas-origin="a->b"\n/>\n<div\n  style={{ background: "hsl(262 83% 66% / 0.16)" }}\n  data-canvas-chrome=""\n/>'), ["6 control background: hsl(262 83% 66% / 0.16)"]);
  });
  test("on-picture: only the comment outline's own fade and tint; the same values elsewhere are refused", () => {
    assert.deepEqual(scan('function Outline({ open }) {\n  const s = { opacity: open ? 0.35 : 1, color: "hsl(0 84% 60% / 0.1)" };\n}\n<Outline fill="hsl(0 84.2% 60.2% / 0.1)" />\n<Box fill="hsl(0 84.2% 60.2% / 0.1)" style={{ opacity: open ? 0.35 : 1 }} />'), [
      "5 foreground fill=hsl(0 84.2% 60.2% / 0.1)",
      "5 opacity opacity: 0.35",
    ]);
  });
  test("focus-dim: only `<test> ? DIM : 1`; DIM on its own or another constant is refused", () => {
    assert.deepEqual(scan('const DIM = 0.25;\nconst FADE = 0.4;\n<g style={{ opacity: dimmed ? DIM : 1 }} />\n<g style={{ opacity: DIM }} />\n<g style={{ opacity: dimmed ? FADE : 1 }} />'), [
      "4 opacity opacity: DIM = 0.25",
      "5 opacity opacity: FADE = 0.4",
    ]);
  });
  test("cover layer: only an empty, aria-hidden, full-cover element; one holding a label, or one that does not cover, is refused", () => {
    assert.deepEqual(scan('<div aria-hidden className="absolute inset-0" style={{ background: "#000", opacity: 0.8 }} />\n<div\n  aria-hidden\n  className="pointer-events-none absolute inset-0"\n  style={{ background: "rgb(0 0 0 / 0.01)" }}\n/>\n<div aria-hidden className="absolute inset-0" style={{ opacity: 0.8 }}>\n  <span>Saved</span>\n</div>\n<div className="absolute inset-0" style={{ opacity: 0.8 }} />\n<div aria-hidden className="absolute right-0" style={{ background: "rgb(0 0 0 / 0.01)" }} />'), [
      "7 opacity opacity: 0.8",
      "10 opacity opacity: 0.8",
      "11 control background: rgb(0 0 0 / 0.01)",
    ]);
  });
  test("step-back: only `<test> ? STEPPED_BACK : 1` in the review mode; on its own or in another file it is refused", () => {
    const src = 'const STEPPED_BACK = 0.55;\n<div style={{ opacity: open ? STEPPED_BACK : 1 }} />\n<div style={{ opacity: STEPPED_BACK }} />';
    assert.deepEqual(scan(src, "core/canvas-focus.tsx"), ["3 opacity opacity: STEPPED_BACK = 0.55"]);
    assert.deepEqual(scan(src, "core/other.tsx"), ["2 opacity opacity: STEPPED_BACK = 0.55", "3 opacity opacity: STEPPED_BACK = 0.55"]);
  });
  test("picture: only an element whose content is a picture alone; one holding a label is refused", () => {
    assert.deepEqual(scan('<a className="hover:opacity-80">\n  <img src={a} alt="" />\n</a>\n<a className="hover:opacity-80">\n  <img src={a} alt="" />\n  <span>Open</span>\n</a>'), ["4 opacity hover:opacity-80"]);
  });
});
