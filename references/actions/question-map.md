# Checklist: editing a question map (project/explore/<slug>/map.json)
Source: SKILL.md, "Ask once, then plan and build straight through"; SKILL.md, "Explorations"; references/declaration.md, "The question map"

For: what an exploration has to answer, written before anything is drawn, with the Write or Edit tool only (the hook refuses it from the shell). Not for: frames declared by hand; `snap.mjs --explore` writes the declaration from the map.

While editing:
- Before the map (SKILL.md, steps 0 to 6): one message asking what was not said (Impeccable's install too), then research,
  groundwork and today's screens at once; PRODUCT.md never asked; inventory, references, platform homework, assets.
- `kind`: "new design" (own structure and visual world) or "restructure" (product's look), from their words; else ask.
- Scope: the pages named; asked for the most important, propose one list in one question (main navigation pages that
  differ, big parts reused in many places), each described from its picture, never its name (`--estimate` lists them, most
  content first; an empty page is never the main page), confirmed once, never asked again. `--estimate --pages <n> --directions <n>`
  past 20 minutes: that message also asks at once or in parts; the pick is `rounds` ("all" or "parts"). One question per
  page, each with `pageKind` (`list`, `detail`, `input`) and `job`, what a person comes to it for ("the overview: what is left").
- Over several pages: one question per page, the same option file names, one section and verdict per option (a new take: `from`).
- An app whose tabs are one page: `at` names the tab's content by what only that tab has (`main.history`, or a class one
  local line adds). Frames of the same tab with more pressed, such as a sheet over it, may show it.
- `asked`: the request in plain words that leave nothing out. `cases`: every case named in it and the discussion (re-read,
  never from memory), each pointing at the states that show it; one shown by a later state needs `"allStates": true`.
- Every state for every kind of user (loading, empty, failed, every plan, credit and permission case the code has), traced
  to the code by its function (`source: "<file>#<function>"`) or marked `new: true`; never a line number, which edits move.
- `options`: the reviewer's number, else three different directions in a first round. `plan` per option: `answers`,
  `differs`, `screen`, `states` (`edges`), `reuse`, `references` (kept pictures; none: ask for them), `look`, each
  required; two taking the same thing from one reference, or two the same `differs`, are refused. `kind` sets `case`.
- Directions over several pages: each once in `explore/<slug>/directions.json` with its `app`; per page only `answers`,
  `screen`, `states`, `pattern` (`navigation`, `leads`, `grouping`, `actions`, `from`); two alike in two parts are refused.
  Per page three of the app's screens, each opened before it is kept, of the page's `kind` and `content` (what it shows: photos, songs, never "settings"; a settings screen for a photo page is refused, or `secondary`, never counted), each ref's `job` naming the
  page's job (a confirmation, waitlist, onboarding or a sheet hiding the page never counts); else find more, or `fewer`. Each ref's `lends` names its part (and control) on the option.
  Same role per page: the main page after the app's home (first screen after sign-in, job line naming the home; `noHome` only when the library has none), a list after its list, a sheet after its sheet.
- References carried by illustrations, card art, photos, 3D objects or textures (their notes or `takes` say so): `look.illustrations` names a pack `assets-check.mjs` verified (`--thiings`, `--pictures`) with its `sources` entry, or the product's images; a build without them is not done.
- `today` with a `slot`: the import and the two `CanvasSlot` lines first, then `slot` by text only the element's line
  holds (`"<file>@<text>"`: an anchor comment, the selector as the code writes it). `today: null` for a new screen;
  `today.app` for an original in another app (`standalone: true`, no slot; a canvas of it there: `verdictsFrom`). `today.steps` press by name, the control's words or a test id every direction keeps, never by position (`nth`, `:nth-child`, `after=`): refused, since a direction may move the control.
- A page that already has a canvas: the map is that canvas's. `standalone`, `compare`, `notes`, `literal`, `variationsOf`
  only when asked; a step not redesigned is `context`. Phone or tablet: `device`; a foldable: `fold`, a question per fold.

Right after:
- `explore-map.mjs --canvas <slug> --from-directions` (`--check` with no directions file) until the map is whole.
- `--print` (every plan check, the `directions:` line; it needs `base.md`): at once every confirmed page, in parts the main page only; keep its text, and
  at once `--go`, no question: it writes the option files; in parts it keeps the main page in `questions` and the rest in `later`, whose references, notes and plans are written while part 1 builds; `--next-pages` checks each and refuses what a page lacks. No brief and no round without the go.
