# Design reference

The canvas viewer as the skill draws it now, locked as pictures and computed styles: re-locked on 2026-11-26 to the reviewed
toolbar, review mode and every part approved until then, from the prebuilt canvas page (tool/app/dist/) over the current-schema
sample. Before that, the reference was the viewer of skill commit e5c39c8 plus the approved variant described below; the tools
that build it (tool/design-ref/build.mjs, render.mjs) are kept. Later steps compare the current viewer against this folder;
nothing here is edited by hand.

## What is here

- `<state>.png`: one picture per state at 1600 by 1000 (and `grouped-1920.png` at 1920 by 1080): the Exploration tab,
  an option switched to today's screen, Hand Off on both tabs, Grouped Screens (fitted, one frame up close, phone),
  User Flows (with and without press highlights), comment mode, a drawn box, a new comment open, a worked comment
  with an answer under review, and the canvas switcher.
- `styles.json`: for every visible element of each state, keyed by its place in the DOM (`tag[data-canvas-*]` or
  `tag:n`, from the canvas root) plus its own text: its box, font family, size, weight, line height, letter spacing,
  smoothing, color, background, border, radius, padding, gap, shadow, opacity, transform, and `drawnIn`, the face
  Chrome actually drew the text in.

- `approved/`: every state again, drawn by the same viewer with the reviewer's later changes that are removals or rules
  rather than new parts (`APPROVED` in `tool/design-ref/build.mjs`): the Exploration tab without its round heading and without
  the separate frame of today's design, a comments queue only on a tab that holds comments, counted across every device the canvas holds, one steady status
  edge (a gap of the canvas ground, then a 4px line at any zoom) on new and failed screens, and the press highlights, their
  arrows and their switch in violet, the Hand Off menu 360px wide, and every icon in a solid color: what its old translucent
  white drew over its surface (the chrome's grey, the note box's, the Hand Off panel's for the info mark, and a tint on each
  review bar), the tabs in one fixed order (Grouped Screens, User Flows, Exploration) with the canvas opening on the first
  one with something on it, and no dots on the tabs, whose review row is the whole canvas's (its new screens and comments
  from every tab, so it shows on every tab while anything waits), and a comment that opens (its pin, the review row) fitted
  with its whole frame and caption in view. The design test holds a state
  against this picture where one exists.
- `approved-parts/<part>/`: the new parts the reviewer has approved, locked as today's canvas drew them at approval (not by
  the e5c39c8 viewer, which never had them). Each holds its states' pictures and, in `styles.json`, only that part's own
  elements. `APPROVED_PARTS` in `tool/design-ref/compare.mjs` names the parts and their states: search, the switcher's
  status dots, Approve and Approve & next, the open pin, Changed Screens, the Design System
  canvas (cards only), its side list and its row pinned at the top of the canvas list, a screen's part chips, and the outline
  on a card a chip opened. The design test holds every element of the part to its locked
  styles and box, and the pixels inside the part's boxes to the locked picture, so any later change to the part's look
  fails. The part keeps `data-canvas-new="<part>"`: the comparison against the e5c39c8 reference still sets it aside, and
  the lint still holds it to `values.json`.
- Cover states (`coverStates` in `tool/design-ref/current.mjs`): parts the sample alone never reaches, served to their own
  states only by routes over the sample (an extended declaration, extra comments, the pictures in `tool/design-ref/cover-sample/`
  made by `make-cover-sample.py`), each in both themes, and marked `data-canvas-new` by the harness in those states only (`markPart`),
  so the same elements stay in the reference's whole-picture check everywhere else. `handoff-send` (the Send button and its menu,
  the menu open on two tabs in both themes, and after a Send and a Copy), `exploration-references` (options as journeys of three frames under a row of
  reference pictures, and options drawn by option, two frames in a row each with its own two pictures), `open-progress` (the page
  a frame's Open shows in its new tab, loading and failed) and `note-attachments` (a comment open with pictures attached, saved
  and being edited). The review-row states (a question waiting, and Approve All with nothing to take) are drawn but not locked.
  A state may also record `facts`, measured from its drawing, which the design test holds to `FACT_RULES` in compare.mjs whatever
  the lock says: reference pictures as tall as their frames, at the frames' gap, each name as far above its picture as a caption
  above its frame, the pictures as far above their frames as the frames above are from the pictures, the option's frames at one
  gap (in a row drawn by option too, each frame's pictures past the pictures before them), and a Send confirmation at the pressed
  width with at most `SEND_SLACK` of room after its words.
  The design test also fails any approved part state that holds none of its part's elements.
- `values.json`: every value the reference uses, by kind (colors, families, type sizes, weights, line heights, radii,
  spacings, shadows), from its computed styles and its stylesheet. New parts of today's canvas may use only these, and the
  few the reviewer approved by name (`APPROVED_VALUES` in compare.mjs: the Changed Screens orange, the part chips' monospace, the
  search matches' orange, and the solid icon greys and tints on the parts that draw icons).

## How it was produced

1. `tool/tests/fixtures/design-sample/`: an invented app in the e5c39c8 declaration schema, with synthetic pictures
   (`tool/design-ref/make-pictures.py`) and comments in every state the viewer shows: new, reopened with history,
   worked (consumed and recaptured since), consumed, answered, liked and disliked.
2. `tool/design-ref/build.mjs`: `git archive e5c39c8` of `core/` and `tool/canvas-page.tsx`, laid out as a project
   held them, bundled by esbuild with `next/navigation` shimmed, styled by Tailwind 3.4.18 over those files with the
   host's theme pieces, plugin and global CSS (`host-theme.mjs`), and Inter loaded as next/font loaded it.
3. `tool/design-ref/render.mjs`: a mock of the comments and shots routes over the fixture, Chrome (Playwright
   1.61.1, software raster, sRGB), each state reached through the viewer's own controls, every step left to come to
   rest before the next.

The replicated styling was checked against a host's real compiled stylesheet: rendered with that
stylesheet instead, every state gave the same computed styles for all elements and the same pixels.

## Regenerate

Once the reviewer has approved a new look of the canvas, with the page rebuilt first (`node tool/app/build.mjs`):
```
node tool/design-ref/relock.mjs --port <a free port> --work <a folder for the renders>
```
It renders the canvas in the 15 reference states and every approved part's states, writes `<state>.png` and `styles.json` here
and in `approved/`, `values.json` from those states and the page's own stylesheet (tool/app/dist/canvas.css), and every
`approved-parts/<part>/` again, rendering until the reference's vocabulary of data-canvas attributes stops changing.

A part approved for the first time gets its states in `PART_STATES` (`tool/design-ref/current.mjs`) where no reference state
shows it, and its entry in `APPROVED_PARTS`; a value the reviewer approves by name goes into `APPROVED_VALUES`.
`node tool/design-ref/current.mjs --port <a free port> --part <part> --out <dir>` renders a part's states into `<dir>` instead,
to look at them before the lock.

The canvases home page (`/design-canvas/`) is the approved part `home`, in ten states (`home-1`, `home-8`, `home-33`,
`home-100` and `home-nothing`, each `-dark` and `-light`): the page over the first 1, 8, 33 or 100 canvases of an invented
store back office (`tool/tests/fixtures/design-home/`, made by its `make-home.py`: each canvas's declaration, what
`?home=1` answers for it, and drawn covers in both themes, a few canvases having only a first screen's picture), beside the
sample's own Design System, and a search that matches none. `current.mjs` serves that project's canvases in the page's inline
data and answers `?home=1`, `&cover=` and `&id=` from the fixture as `core/shots-route.ts` does; it marks the page
`data-canvas-new="home"` once every card's picture has loaded, and the Settings menu's one-time row as already seen.

`DESIGN_REF_PORT=<port> node --test tool/tests/design-reference.test.mjs` locks again into a temporary folder and fails on any
byte of the reference states, approved/ or values.json that differs. `tool/tests/design-ui.test.mjs` holds the canvas as the
skill ships it against this folder, the approved parts element by element and pixel by pixel. The pictures depend on the
machine's fonts.
