# Checklist: writing an option file (project/explore/<slug>/<question>/<n>-<name>.tsx; `.js` on a plain HTML app)
Source: SKILL.md, "Where each option is drawn"; SKILL.md, "Explorations"; references/declaration.md, "The question map"

For: one option of one question, built in the real code base and photographed inside the real screen, with the Write or
Edit tool only (the hook refuses it from the shell). Never an HTML prototype, a wireframe or a drawn stand-in.
While editing:
- Every option is a screen a person could ship: the product's numbers, actions and logic unchanged, built from the
  platform's standard controls (on iOS: lists, cards, sheets, segmented controls, a tab bar), never a diagram or poster.
- Build what the option's plan in the map says (`--plan <question>/<n>` prints it), one direction at a time; `--go`
  wrote the option files. After writing a direction: `explore-look.mjs --canvas <slug> --direction <id>`, open every
  picture it names, fix what you see, and run it again until `LOOK PASS` (a second look that changed the screens).
  A helper building a direction is started with the text of `explore-map.mjs --canvas <slug> --brief <direction>`.
- Export `option` (`label`, `note`) and `states`, one per state the map names; a state the map does not name is refused.
- The option changes only the part being redesigned, inside the real screen with the real data around it. On a question
  with a `slot` it never draws the screen again; each state takes the props the slot passes.
- Build from the product's own parts: `components.mjs find "<what>"` before writing UI. A raw button, input, select,
  textarea, dialog or table where the product has a part is refused unless a `// design-canvas:bespoke <why>` line
  sits on it or above it: each line excuses that one control, never the file.
- A new look is built in the product's own code (its CSS and markup), and the option only switches it on; an option's own
  stylesheet, classes the product lacks or style attributes are refused, whatever bespoke lines it has.
- Never emoji as interface, never an icon or picture drawn in the option (fixed SVG path data or points): use the
  product's own icons or the library the plan names; the product's own emoji or pictures pass, named as the product's.
- A plain app's option whose region (the map's `at`) is most of its screen shows a look the app draws itself, its own
  markup from the same data and handlers (`export const look = "<name>"`, the app's `window.__canvasApp.look`); today's
  content moved into a wrapper and restyled is refused, as is anything the option adds or an amount the look drops.
- What a direction is (the `directions:` line) decides the look. A new design brings its own world after its reference:
  today's icons kept, or today's typefaces, sizes and accent, or one world shared with a sibling are refused, naming what
  is the same. A restructure keeps the product's look: a typeface or a color the product does not have is refused.
- A whole-screen option mostly today's or another option's, a part that changes almost nothing, words in the color behind
  them, a word broken mid-word: each is refused with the option's file and the part. Give the content another structure.
- An option that is a whole page says `export const page = "<the address it stands for>"` and draws only its content.
- A name and its import change in one edit; never end an Edit's old or new text on a space.

Right after:
- `option-lint.mjs --canvas <slug>` checks the option files; then build the round with `snap.mjs --explore <slug>`.
- The hand-over goes per option: the new copy and, on a question that compares, what it no longer shows of today's screen.

Traps:
- Option files stay out of every commit; at done, the pick is built into the app's own files.
- The reviewer's words stay in the chat: the hook refuses 12 or more of them in a row in a file git would commit.
