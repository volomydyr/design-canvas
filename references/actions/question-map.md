# Checklist: editing a question map (project/explore/<slug>/map.json)
Source: SKILL.md, "Plan in chat, build on the go"; SKILL.md, "Explorations"; references/declaration.md, "The question map"

For: what an exploration has to answer, written before anything is drawn, with the Write or Edit tool only (the hook
refuses it from the shell). Not for: frames declared by hand; `snap.mjs --explore` writes the declaration from the map.

While editing:
- Before the map, in order (SKILL.md, steps 0 to 5): Impeccable, the inventory of today's screens, one message asking
  only what was not said, references page for page with notes, platform homework, assets verified by name.
- `kind`: "new design" (each direction its own structure and visual world) or "restructure" (a new structure in the
  product's look), only from the reviewer's words: when they did not say, ask (step 2), never guess.
- One question per section: each screen the reviewer wants options for is its own question. Read literally.
- Options that each span several key screens: still one question per page, the same option file names in every page's
  folder; the round draws one section per option, one verdict per option. A new take of a liked option: the same new file
  name in every page's folder, its `option` saying `from: "<the liked option's id>"`; a second row, never a section.
- An app whose tabs are one page: `at` names the tab's content by what only that tab has (`main.history`, or a class one
  local line adds). Frames of the same tab with more pressed, such as a sheet over it, may show it.
- `asked`: what the reviewer asked for this section, in plain words that leave nothing out. Their exact words stay in the
  chat, never in the project's files.
- `cases`: every case the reviewer named, in the request and the discussion before it (re-read it, never from memory),
  each pointing at the states that show it. A case shown by a later state needs `"allStates": true`.
- Every state for every kind of user (loading, empty, failed, every plan, credit and permission case the code has), traced
  to the code (`source: "<file>:<line>"`) or marked `new: true`.
- `options`: the reviewer's number, else three different directions in a first round. `plan`: per option, `answers` and
  its requirement plan: `differs`, `screen`, `states` (`edges`), `reuse`, `references`, `look`, each required. Each plan
  names at least one kept reference picture (none means no plan: ask for pictures); no two take the same thing
  from one reference, and two `differs` that say the same are refused. A written `kind` sets the look's `case`.
- Directions over several pages: each once in `explore/<slug>/directions.json`, per page only `answers`, `screen`, `states`.
- `today` with a `slot`: put the import and the two `CanvasSlot` lines in first, then name `slot` by the line the element
  sits on after them. `today: null` for a new screen. `today.app` when the original lives in another app (then
  `standalone: true` and no slot); when that app's project has a canvas of the page, the options go there (`verdictsFrom`).
- A page that already has a canvas: the map is that canvas's; a new canvas for it is refused.
- `standalone`, `compare`, `notes`, `literal` and `variationsOf` only when the reviewer asks for them.
- A step the reviewer did not ask to redesign is never drawn by the agent: it is `context`, the real screen unchanged.
- A phone or tablet question says `device`; a foldable says `fold`, one page on both folds being two questions.

Right after:
- `explore-map.mjs --canvas <slug> --from-directions` (`--check` with no directions file) until the map is whole.
- Show the sections in chat (`--print`, with the `directions:` line; it needs `base.md`), end the turn and wait; once
  the reviewer has answered, `--go` records it and writes the option files. No brief and no round run without it.
