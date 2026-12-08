# Checklist: writing an option file (project/explore/<slug>/<question>/<n>-<name>.tsx; `.js` on a plain HTML app)
Source: SKILL.md, "Where each option is drawn"; SKILL.md, "Explorations"; references/declaration.md, "The question map"

For: one option of one question, built in the real code base and photographed inside the real screen, with the Write or
Edit tool only (the hook refuses it from the shell). Never an HTML prototype, a wireframe or a drawn stand-in.
While editing:
- Every option is a screen a person could ship: the product's numbers, actions and logic unchanged, built from the
  platform's standard controls (on iOS: lists, cards, sheets, segmented controls, a tab bar), never a diagram or poster.
- Build what the plan says (`--plan <question>/<n>`), one direction at a time: the reference's structure first (the page's
  `pattern`), then its look, with the pictures it shows (illustrations, 3D objects, textures) from the plan's picture
  source, never plain cards in their place; its colors over today's structure fail. Then `explore-look.mjs --canvas <slug>
  --direction <id>`: open every picture, compare each built screen with its beside picture (structure, look, pictures), fix,
  run again until `LOOK PASS`. A helper building a direction gets the text of `--brief <direction>`; `--go` wrote the files (in parts, `--next-pages` writes each later part's): on React, starters to design inside, every save checked at once (`option-lint.mjs --fast`), the look run once all pages are designed.
  Move anything; a control the map's `today.steps` press keeps its words or its test id. A fix before the hand-over is welcome: run the look again.
- Export `option` (`label`, `note`) and `states`, one per state the map names (no other); it changes only the part
  redesigned, inside the real screen and data; at a `slot` it takes the slot's props.
- Build from the product's own parts: `components.mjs find "<what>"` before writing UI. A raw button, input, select,
  textarea, dialog or table where the product has a part is refused unless a `// design-canvas:bespoke <why>` line
  sits on it or above it: each line excuses that one control, never the file.
- A new look is built in the product's own code, and the option only switches it on; its own stylesheet, classes the product lacks or style attributes are refused.
- Never emoji as interface, never an icon or picture drawn in the option (fixed SVG path data or points): the product's own or the plan's library.
- A plain app's option whose region (the map's `at`) is most of its screen shows a look the app draws itself, its own
  markup from the same data and handlers (`export const look = "<name>"`, the app's `window.__canvasApp.look`); today's
  content moved into a wrapper and restyled is refused, as is anything the option adds or an amount the look drops.
- What a direction is (the `directions:` line) decides the look. A new design brings its own world after its reference:
  today's icons kept, or today's typefaces, sizes and accent, or one world shared with a sibling are refused, naming what
  is the same. A restructure keeps the product's look: a typeface or a color the product does not have is refused.
- A whole-screen option mostly today's or another option's, a part that changes almost nothing, words in the color behind
  them, a word broken mid-word: each is refused with the option's file and the part. Give the content another structure.
- An option that is a whole page says `export const page = "<the address it stands for>"` and draws only its content. A name and its import change in one edit; never end an Edit's old or new text on a space.

Right after:
- `option-lint.mjs --canvas <slug>` checks the option files; then build the round with `snap.mjs --explore <slug>`. The
  hand-over goes per option: the new copy and, on a question that compares, what it no longer shows of today's screen.

Traps:
- Option files stay out of every commit; at done, the pick is built into the app's own files. The reviewer's words stay
  in the chat: the hook refuses 12 or more of them in a row in a file git would commit.
- A check that still refuses after one fix in the option's own code is a tool fault: say it in one plain sentence and go on;
  never edit, rebuild or reproduce the skill's tools or the canvas's runtime.
