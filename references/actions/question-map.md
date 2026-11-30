# Checklist: editing a question map (project/explore/<slug>/map.json)
Source: SKILL.md, "Plan in chat, build on the go"; SKILL.md, "Explorations"; references/declaration.md, "The question map"

For: what an exploration has to answer, written before anything is drawn, with the Write or Edit tool only (the hook
refuses it from the shell). Not for: frames declared by hand; `snap.mjs --explore` writes the declaration from the map.

While editing:
- Before the map, in order (SKILL.md, steps 0 to 5): Impeccable, the inventory of today's screens, one message asking
  only what was not said, references page for page with notes, platform homework, assets verified by name.
- `kind`: "new design" (each direction its own structure and visual world) or "restructure" (a new structure in the
  product's look), only from the reviewer's words: when they did not say, ask (step 2), never guess.
- Scope: the pages named; asked for the most important, propose one list in one question (main navigation pages that
  differ, big parts reused in many places), confirmed once, never asked again. One question per page, read literally,
  each with `pageKind`: `list` (a home or a list), `detail` (a detail or an editor) or `input` (amount, form, choice).
- Options spanning several pages: one question per page, the same option file names in every page's folder, one section
  and one verdict per option. A new take of a liked option: one new name in every folder, `from: "<its id>"`, a second row.
- An app whose tabs are one page: `at` names the tab's content by what only that tab has (`main.history`, or a class one
  local line adds). Frames of the same tab with more pressed, such as a sheet over it, may show it.
- `asked`: what the reviewer asked, in plain words that leave nothing out. `cases`: every case they named, in the request
  and the discussion before it (re-read, never from memory), each pointing at the states that show it; a case shown by
  a later state needs `"allStates": true`.
- Every state for every kind of user (loading, empty, failed, every plan, credit and permission case the code has), traced
  to the code by its function (`source: "<file>#<function>"`) or marked `new: true`; never a line number, which edits move.
- `options`: the reviewer's number, else three different directions in a first round. `plan` per option: `answers`,
  `differs`, `screen`, `states` (`edges`), `reuse`, `references` (kept pictures; none: ask for them), `look`, each
  required; two taking the same thing from one reference, or two the same `differs`, are refused. `kind` sets `case`.
- Directions over several pages: each once in `explore/<slug>/directions.json` with its `app`; per page only `answers`,
  `screen`, `states`, `pattern` (the app's `navigation`, `leads`, `grouping`, `actions`, and `from`: its screens); three of
  the app's screens per page of the page's `kind` (`of` names the app); two the same in two pattern parts are refused.
- `today` with a `slot`: the import and the two `CanvasSlot` lines first, then `slot` by text only the element's line
  holds (`"<file>@<text>"`: an anchor comment, the selector as the code writes it). `today: null` for a new screen;
  `today.app` for an original in another app (`standalone: true`, no slot; a canvas of it there: `verdictsFrom`).
- A page that already has a canvas: the map is that canvas's; a new canvas for it is refused. `standalone`, `compare`,
  `notes`, `literal` and `variationsOf` only when asked. A step not asked to redesign is `context`, the real screen.
- A phone or tablet question says `device`; a foldable says `fold`, one page on both folds being two questions.

Right after:
- `explore-map.mjs --canvas <slug> --from-directions` (`--check` with no directions file) until the map is whole.
- Show every confirmed page in chat (`--print`, with the `directions:` line; it needs `base.md`), end the turn and wait;
  `--go` records the answer, writes the option files and, over several pages, keeps the main page in `questions` and the rest in `later` for the next rounds (`--next-pages`). No brief and no round run without it.
