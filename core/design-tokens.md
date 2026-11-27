# The canvas's own palette, written out

Every value the canvas draws itself with is a literal in `core/`, never a token of the project it is
installed in. This file is the record of what those literals are and where they came from, so that a
future reader can tell a deliberate value from a stray one.

The canvas is reused as is in every project, and it is restrained on purpose: a colorful or decorated canvas
biases the reviewer and hides where the real design is. A canvas that inherits the host project's brand competes with the frames it holds, and it stops being
the same instrument from one project to the next. So none of these are configurable.

| Where                                     | Literal                                                                                                                                 | What it is                                                                                                                                          |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| The stage                                 | `hsl(192 12% 13%)`                                                                                                                      | Dark gray, deliberately not near-black: a captured screen can be light or dark and both have to read as sitting **on** something.                   |
| Tooltip panel                             | `hsl(192 12% 18%)`                                                                                                                      | The stage's own hue, five points lighter: a tooltip floats over the frames, so it is raised rather than sunken.                                      |
| Chrome: toolbar, note box, handoff panel | `hsl(180 15% 5.5%)`                                                                                                                     | Near-black, one step below the stage, so the controls sit under the frames rather than beside them.                                                 |
| New-screen edge and its bar                | `hsl(206 92% 66% / 0.95)` on the frame, `hsl(206 58% 36%)` on the bar                                                                    | The one blue in the tool. A screen the reviewer has never seen gets a line in it outside a gap of the stage's color (`statusLine` in `canvas-frame.tsx`), and the bar turns the same hue while stepping through them, so unseen designs and comments to approve are told apart by color before either is read. Green stays the review color. |
| Changed-screen edge and its bar | `hsl(32 100% 62% / 0.95)` outside a gap of the stage's `hsl(192 12% 13%)` on the frame, 2 + 2 screen pixels at any zoom; `hsl(30 100% 36%)` on the bar | The changed queue's own orange: a seen frame whose picture changed since. The gap of canvas ground keeps it readable on light and dark screenshots and at fit zoom. |
| Annotations: outline, pin, failure chip  | `hsl(0 84.2% 60.2%)` on `hsl(210 40% 98%)`                                                                                              | The only red anywhere near this tool. An annotation has to be findable on any design, which is the opposite requirement to the canvas's own chrome. |
| The outline burned into the handoff PNG   | `#e11d48`                                                                                                                               | Drawn in a `<canvas>` rather than in CSS, so it is written where it is used, in `canvas-comments.tsx`.                                                 |
| Frame edge                                | `0 0 0 3px hsl(0 0% 100% / 0.14)` plus a wide soft shadow                                                                               | A hairline drawn as a **shadow, never a border**: see the trap list.                                                                               |
| Type steps                                | `0.75rem` and `0.8125rem` for most screen-sized chrome (`0.625rem` to `1.25rem` in all); 23 / 26 / 28 / 42 / 132 **world** pixels for most of what is drawn on the canvas (22 to 132 in all) | Screen-sized text is a control; world-sized text is part of the drawing and scales with the frames.                                                 |
| Motion                                    | `220ms`, `cubic-bezier(0.22, 1, 0.36, 1)`                                                                                               | Written on the chrome's hover transitions; what the compilation draws for them, and the timing of panels and bars, are below.                                                                                    |
| Chrome words and icons                    | `rgb(255 255 255)` chosen or hovered, `rgb(182 183 183)` quiet, `rgb(121 124 124)` faint (a shortcut key, a count, a section label, an empty view's tab, the least that still reads at 4.5 to 1 on the chrome); on the white Send, `rgb(121 124 124)` for its count and `rgb(160 164 164)` for its words after a send | Always solid, never white at an opacity: a translucent icon draws lighter where its strokes overlap. Each grey is what the white it replaced drew over the chrome surface (white at 70 percent is `rgb(182 183 183)`); the dimmest is for a view with nothing to show, still pressable. |
| Top of the canvas                         | 44 high: 4 of padding around 36-high controls, 8 between its two groups, a 1 by 20 divider with 8 on either side (`TOP_SURFACE`, `TOP_ITEM`, `TOP_DIVIDER` in `canvas-motion.tsx`) | Two groups, each one surface holding its controls directly: the views, the divider and the devices; then Comment and Send to Claude. A selected view, device or Comment on is the same solid fill, `rgb(51 54 54)`; hover is `rgb(31 35 35)` and the divider `rgb(46 49 49)`, what white at 16, 8 and 14 percent drew on the chrome. On the white Send a part's hover is `rgb(240 240 240)` and its hairline `rgb(216 217 217)`. |
| Press                                     | `brightness(0.88)` while the pointer is down (`PRESSED`, on every bar control) | A slightly darker fill whatever the control draws, quiet, selected or the white Send. A change of state, not a motion, so it shows under reduced motion too. |
| Keyboard focus ring                       | `hsl(0 0% 100% / 0.4)`, one screen pixel at any zoom (`FOCUS_RING` in `canvas-motion.tsx`); `hsl(200 15% 12% / 0.4)` on the light boundary card | Every pressable control, shown for the keyboard only (`:focus-visible`). Controls drawn on the canvas read the zoom from `--canvas-inv-zoom`. |
| Font                                      | `Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`                                            | Named on the canvas root rather than inherited, so the page's own font classes cannot change the type scale under it.                                    |
| Layers                                    | `50` for the note box, `59` for the Design System's side list, `60` for the toolbar and the review row, `200` for tooltips                                                                                             | Written as `z-[50]` / `z-[59]` / `z-[60]` / `z-[200]` rather than as named layers.                                                           |

Every value is a literal, so the folder works in any project: a project has none of a design system's
token names by default, and a canvas built against missing tokens renders as an unstyled wireframe.

**The classes ship prebuilt.** The values are literals written as Tailwind arbitrary-value classes, and
`tool/app/build.mjs` compiles them into `tool/app/dist/canvas.css` the way the reference host compiles them (Tailwind 3
under the host's theme pieces, `tool/design-ref/host-theme.mjs`). The canvas runs on its own server from the skill, so no
project stylesheet reaches it.

**What that compilation really draws**, and what the design test holds (`tool/tests/design-ui.test.mjs`):
- Motion: `duration-[220ms]` and `ease-[cubic-bezier(0.22,1,0.36,1)]` are ambiguous to the host's animation plugin, so
  Tailwind emits nothing for them and those hover transitions run at 150ms on Tailwind's default curve, as in the
  reference host. The open and close of panels and bars uses `MOTION_MS` (140ms) and `EASE` (`cubic-bezier(0.22, 0.61, 0.36, 1)`) in
  `canvas-motion.tsx`.
- Font: the root asks for `Inter` by name and no face is registered under that name, so the text draws in the system
  face (`-apple-system` on macOS), antialiased, as the reference host draws it.

## Solid greys: no translucent icon, label or control

Icons and text are drawn in a solid color, never in white or black at an opacity and never under an `opacity` below 1, and the
same holds for the fills, borders and rings of controls: where the strokes of a translucent icon overlap they draw lighter, and a
translucent label changes with whatever is under it. Each value below is what the old translucent mix drew on its own surface,
rounded; values within 2 of each other on every channel are one literal, and a solid a part already had is kept.
`tool/tests/solid-colors.test.mjs` refuses any new translucent foreground, control fill or dimming opacity, and names the few
things that may still use an alpha (shadows, a full-cover scrim, the ends of a fade, a loading placeholder's pulse, marks drawn
on a picture, the focus dim, the keyboard focus ring, the Open replay's panel over the app). On the Exploration tab the section
panels take the stage's color and the stage the panel's (`STAGE_LIFTED` marks the stage `canvas-explore`), so what sits on a
frame's surroundings carries a second value under `[.canvas-explore_&]:`.

| Value | The mix it stands for | Where |
| ----- | --------------------- | ----- |
| `rgb(19 24 25)` | the bars and boxes at 60% over the stage | canvas-handoff.tsx |
| `rgb(22 26 26)` | white at 4% over the bars and boxes | canvas-comments.tsx |
| `rgb(27 31 31)` | the bars and boxes at 60% over a section panel; white at 6% over the bars and boxes; already a solid in the canvas, kept | canvas-comments.tsx, canvas-handoff.tsx, canvas-settings.tsx, canvas-switcher.tsx, note-attachments.tsx |
| `rgb(44 23 23)` | rgb(239 68 68) at 14% over the bars and boxes | canvas-motion.tsx, note-attachments.tsx |
| `rgb(58 27 27)` | rgb(239 68 68) at about 20% over the bars and boxes: the delete wash one step deeper (light twin rgb(251 218 218)) | note-attachments.tsx |
| `rgb(72 31 31)` | rgb(239 68 68) at about 27% over the bars and boxes: the delete wash two steps deeper (light twin rgb(249 207 207)) | note-attachments.tsx |
| `rgb(28 33 33)` | already a solid in the canvas, kept | note-attachments.tsx |
| `rgb(31 35 35)` | white at 10% over the large view's scrim; white at 8% over the bars and boxes; white at 8% over the review page's panel; already a solid in the canvas, kept | canvas-comments.tsx, canvas-frame.tsx, canvas-handoff.tsx, canvas-motion.tsx, canvas-switcher.tsx, page.html, system-outline.tsx |
| `rgb(32 36 36)` | already a solid in the canvas, kept | canvas-settings.tsx, canvas-switcher.tsx |
| `rgb(20 35 54)` | rgb(59 130 246) at 16% over the review page's panel | page.html |
| `rgb(34 40 40)` | white at 4% over the list and notice pages | canvas-page.tsx |
| `rgb(38 42 42)` | white at 10% over the bars and boxes; white at 6% over the Design System list; white at 6% over the list and notice pages; already a solid in the canvas, kept | canvas-comments.tsx, canvas-page.tsx, note-attachments.tsx, system-outline.tsx |
| `rgb(37 30 56)` | already a solid in the canvas, kept | canvas-view.tsx |
| `rgb(37 43 44)` | white at 4% over the stage; already a solid in the canvas, kept | canvas-frame.tsx, canvas-place.tsx |
| `rgb(42 46 46)` | white at 12% over the bars and boxes; white at 8% over the Design System list | canvas-comments.tsx, canvas-frame.tsx, system-outline.tsx |
| `rgb(46 49 49)` | already a solid in the canvas, kept | canvas-motion.tsx |
| `rgb(46 50 50)` | white at 14% over the bars and boxes; white at 14% over the review page's panel; white at 7% over the stage; white at 8% over the list and notice pages; already a solid in the canvas, kept | canvas-comments.tsx, canvas-frame.tsx, canvas-handoff.tsx, canvas-page.tsx, canvas-settings.tsx, canvas-surface.tsx, cleanup-world.tsx, note-attachments.tsx, page.html, system-world.tsx |
| `rgb(51 54 54)` | white at 16% over the bars and boxes; already a solid in the canvas, kept | canvas-motion.tsx |
| `rgb(49 55 57)` | white at 8% over the stage; white at 9% over the stage | canvas-frame.tsx, canvas-handoff.tsx |
| `rgb(34 76 60)` | rgb(48 181 119) at 28% over the stage | canvas-frame.tsx |
| `rgb(53 59 60)` | white at 4% over a section panel | canvas-frame.tsx, page.html |
| `rgb(56 59 59)` | white at 18% over the bars and boxes | canvas-comments.tsx |
| `rgb(43 57 75)` | white at 10% over rgb(59 130 246) at 16% over the review page's panel | page.html |
| `rgb(88 45 46)` | rgb(239 68 68) at 28% over the stage | canvas-frame.tsx |
| `rgb(58 62 62)` | white at 12% over the stage; white at 18% over the review page's panel; white at 20% over the large view's scrim; already a solid in the canvas, kept | canvas-frame.tsx, note-attachments.tsx, page.html |
| `rgb(81 65 48)` | rgb(249 133 31) at 18% over a section panel; rgb(249 133 31) at 18% over white at 7% over the review page's stage | canvas-search.tsx, page.html |
| `rgb(61 67 68)` | white at 14% over the stage; white at 6% over white at 5% over white at 4% over the stage; white at 7% over a section panel; white at 8% over a section panel; already a solid in the canvas, kept | canvas-edges.tsx, canvas-frame.tsx, canvas-handoff.tsx, canvas-place.tsx, canvas-surface.tsx, page.html |
| `rgb(63 69 70)` | white at 22% over the bars and boxes; white at 5% over a frame's ground; white at 9% over a section panel; already a solid in the canvas, kept | canvas-comments.tsx, canvas-frame.tsx |
| `rgb(66 68 68)` | already a solid in the canvas, kept | note-attachments.tsx |
| `rgb(71 75 75)` | white at 12% over a section panel; white at 12% over white at 7% over the review page's stage; white at 25% over the bars and boxes; already a solid in the canvas, kept | canvas-comments.tsx, canvas-frame.tsx, canvas-handoff.tsx, page.html |
| `rgb(73 78 79)` | white at 14% over a section panel; white at 5% over white at 5% over a frame's ground; already a solid in the canvas, kept | canvas-frame.tsx, canvas-handoff.tsx |
| `rgb(75 80 81)` | white at 6% over white at 5% over a frame's ground; already a solid in the canvas, kept | canvas-frame.tsx |
| `rgb(78 81 81)` | already a solid in the canvas, kept | canvas-review.tsx |
| `rgb(80 83 83)` | white at 22% over the stage; already a solid in the canvas, kept | canvas-frame.tsx, canvas-search.tsx |
| `rgb(80 85 86)` | white at 22% over a frame with no original at 60% over a section panel | canvas-handoff.tsx |
| `rgb(81 88 89)` | already a solid in the canvas, kept | page.html |
| `rgb(85 90 91)` | white at 22% over a frame with no original at 60% over a frame with no original | canvas-handoff.tsx |
| `rgb(121 79 74)` | rgb(255 154 143) at 45% over the review page's panel | page.html |
| `rgb(92 95 95)` | already a solid in the canvas, kept | canvas-review.tsx |
| `rgb(92 96 96)` | white at 22% over a section panel; already a solid in the canvas, kept | canvas-frame.tsx |
| `rgb(89 97 98)` | rgb(184 195 196) at 45% over the review page's panel | page.html |
| `rgb(97 100 100)` | white at 35% over the bars and boxes | canvas-handoff.tsx, canvas-motion.tsx |
| `rgb(99 105 106)` | white at 28% over the explain card | canvas-explain.tsx |
| `rgb(103 107 109)` | white at 27.72% over a section panel; white at 27.72% over white at 7% over the review page's stage | canvas-edges.tsx, page.html |
| `rgb(106 109 109)` | white at 35% over the note field or the device switch's group (both white at 6% over the bars and boxes) | canvas-comments.tsx |
| `rgb(77 139 112)` | white at 16% over the Comments to Review bar | canvas-motion.tsx, canvas-review.tsx |
| `rgb(109 112 112)` | white at 40% over the bars and boxes; already a solid in the canvas, kept | canvas-comments.tsx, canvas-search.tsx, canvas-settings.tsx |
| `rgb(112 115 115)` | white at 35% over white at 4% over the list and notice pages | canvas-page.tsx |
| `rgb(115 119 119)` | rgb(242 245 245) at 45% over the review page's panel; white at 33.6% over a section panel; white at 33.6% over white at 7% over the review page's stage; white at 35% over the explain card; white at 40% over the Design System list; already a solid in the canvas, kept | canvas-edges.tsx, canvas-explain.tsx, canvas-handoff.tsx, page.html, system-outline.tsx |
| `rgb(195 118 41)` | white at 16% over the Changed Screens bar | canvas-review.tsx |
| `rgb(73 124 163)` | white at 16% over the New Screens bar | canvas-review.tsx |
| `rgb(118 121 121)` | white at 16% over the approved comment's bar; white at 40% over the note field or the device switch's group (both white at 6% over the bars and boxes) | canvas-comments.tsx, canvas-review.tsx |
| `rgb(110 113 113)` | a Cleanup sheet's caption (was the bars and boxes at 55% over white, darkened to 4.9 to 1) | cleanup-world.tsx |
| `rgb(121 124 124)` | the bars and boxes at 55% over white; already a solid in the canvas, kept; the menus' counts, section labels and an empty view's tab, raised to it to read at 4.5 to 1 on the bars and boxes | canvas-comments.tsx, canvas-motion.tsx, canvas-search.tsx, canvas-settings.tsx, canvas-switcher.tsx, cleanup-world.tsx, note-attachments.tsx |
| `rgb(96 152 128)` | white at 25% over the Comments to Review bar | canvas-review.tsx |
| `rgb(125 129 130)` | white at 40% over white at 4% over the stage; white at 40% over white at 6% over the list and notice pages | canvas-frame.tsx, canvas-page.tsx |
| `rgb(129 132 132)` | white at 45% over the list and notice pages; the Design System list's group heading and count, raised to it to read at 4.5 to 1 on that list | canvas-page.tsx, system-outline.tsx |
| `rgb(201 133 64)` | white at 25% over the Changed Screens bar | canvas-review.tsx |
| `rgb(93 138 173)` | white at 25% over the New Screens bar | canvas-review.tsx |
| `rgb(133 136 136)` | white at 25% over the approved comment's bar; white at 40% over a frame's ground; white at 50% over the bars and boxes | canvas-comments.tsx, canvas-frame.tsx, canvas-handoff.tsx, canvas-review.tsx |
| `rgb(138 140 140)` | white at 50% over white at 4% over the bars and boxes; the canvas menu's counts, raised to it to read at 4.5 to 1 on a selected row | canvas-comments.tsx, canvas-switcher.tsx |
| `rgb(139 92 221)` | rgb(149 96 240) at 90% over a section panel | canvas-edges.tsx |
| `rgb(152 154 154)` | white at 50% over white at 14% over the bars and boxes; white at 55% over the Design System list; white at 55% over the list and notice pages | canvas-comments.tsx, canvas-page.tsx, main.tsx, system-outline.tsx |
| `rgb(153 156 157)` | white at 55% over the stage | canvas-handoff.tsx, canvas-view.tsx |
| `rgb(158 159 159)` | white at 55% over white at 4% over the list and notice pages; white at 60% over the large view's scrim; white at 60% over the bars and boxes; the Cleanup tab's count of items left, raised to it to read at 4.5 to 1 on a selected tab | canvas-comments.tsx, canvas-frame.tsx, canvas-handoff.tsx, canvas-page.tsx, canvas-view.tsx |
| `rgb(157 161 162)` | white at 55% over the explain card | canvas-explain.tsx |
| `rgb(160 164 164)` | white at 55% over a section panel; white at 55% over white at 7% over the review page's stage; already a solid in the canvas, kept | canvas-edges.tsx, canvas-frame.tsx, canvas-handoff.tsx, canvas-place.tsx, canvas-view.tsx, page.html |
| `rgb(156 163 175)` | an existing literal; already a solid in the canvas, kept | canvas-page.tsx, system-outline.tsx |
| `rgb(165 167 168)` | white at 55% over white at 7% over white at 7% over the review page's stage; white at 60% over the stage | canvas-frame.tsx, canvas-handoff.tsx, page.html |
| `rgb(167 170 170)` | white at 55% over a frame with no original | canvas-frame.tsx, canvas-handoff.tsx |
| `rgb(171 173 174)` | white at 60% over a section panel; white at 60% over a tooltip; white at 60% over white at 9% over the stage | canvas-frame.tsx, canvas-handoff.tsx, canvas-tooltip.tsx, cleanup-world.tsx |
| `rgb(179 181 181)` | white at 60% over a frame with no original; white at 60% over white at 9% over a section panel | canvas-frame.tsx, canvas-handoff.tsx |
| `rgb(182 183 183)` | an existing literal; white at 70% over the large view's scrim; already a solid in the canvas, kept | canvas-comments.tsx, canvas-frame.tsx, canvas-handoff.tsx, canvas-motion.tsx, canvas-settings.tsx, canvas-switcher.tsx, canvas-tooltip.tsx, note-attachments.tsx |
| `rgb(185 187 187)` | white at 70% over the Design System list | system-outline.tsx |
| `rgb(190 196 197)` | already a solid in the canvas, kept | canvas-place.tsx |
| `rgb(206 207 207)` | white at 75% over white at 5% over white at 7% over the review page's stage; white at 80% over the bars and boxes | canvas-comments.tsx, page.html |
| `rgb(209 210 210)` | white at 80% over the list and notice pages | main.tsx |
| `rgb(212 213 214)` | white at 80% over the explain card | canvas-explain.tsx |
| `rgb(216 217 217)` | the bars and boxes at 16% over white; already a solid in the canvas, kept | canvas-handoff.tsx |
| `rgb(219 219 219)` | white at 85% over the bars and boxes; white at 85% over the large view's scrim; white at 85% over the note field or the device switch's group (both white at 6% over the bars and boxes); already a solid in the canvas, kept | canvas-comments.tsx, canvas-frame.tsx, canvas-place.tsx |
| `rgb(221 222 222)` | white at 85% over the stage | canvas-frame.tsx |
| `rgb(223 224 225)` | black at 12% over white; white at 85% over a section panel; white at 85% over white at 7% over the review page's stage | canvas-frame.tsx, canvas-comments.tsx, canvas-handoff.tsx, cleanup-world.tsx, page.html |
| `rgb(228 229 229)` | an existing literal; already a solid in the canvas, kept | canvas-review.tsx |
| `rgb(223 234 230)` | white at 85% over the Comments to Review bar; already a solid in the canvas, kept | canvas-motion.tsx, canvas-review.tsx |
| `rgb(244 231 217)` | white at 85% over the Changed Screens bar | canvas-review.tsx |
| `rgb(231 231 231)` | white at 85% over the approved comment's bar | canvas-review.tsx |
| `rgb(223 232 239)` | white at 85% over the New Screens bar; already a solid in the canvas, kept | canvas-review.tsx |
| `rgb(240 240 240)` | already a solid in the canvas, kept | canvas-handoff.tsx |

## The light theme

Dark is the default. A light theme is chosen in the switcher's Settings (Dark, Light, Match My Computer; core/canvas-theme.ts) and
drawn by core/canvas-light.ts, the one place its values come from: every rule of the canvas's stylesheet that sets a color gets a
light twin scoped to `[data-canvas-theme="light"]`. A grey on the chrome becomes the ink `rgb(16 16 16)` at the same strength over
white (words lifted and held at 4.5 to 1 at least, lines at three quarters); in the world the stage becomes `rgb(237 237 237)`, a
panel or chip stays lifted (white at its strength times 8.86 over the stage), words and lines take the ink; hues stay, but for the
few tints made to be read on the dark chrome (`HUES`). Colors written in code read properties with their dark values as fallbacks
(`--canvas-stage`, `--canvas-frame-line`, `--canvas-frame-shadow`, `--canvas-box-shadow`, `--canvas-card*`, `--canvas-edge*`,
`--canvas-match`). The page's ground is `--canvas-ground` (tool/server/open-look.mjs `GROUNDS`), set before the first paint. Never
changed by the theme: the pictures, the review row, tooltips, the large picture view, the Design System and Cleanup sheets, a
paper ground written `bg-[#fff]`. Stated over the generated twins: an empty view's card (and the card saying the screen is too small) is
white with the part cards' hairline, lifted off the stage; a part's Where It's Used chip is white with a line of `rgb(160 164 164)`; a busy
button (disabled while its spinner runs) is `rgb(97 100 100)` with white words; an unavailable Ask Claude on an empty view's card has its words
and icon in `rgb(118 118 118)`; the Send pill's parts take a solid button's hover twin under the pointer; a bar holding an open menu rises above the other bars.
