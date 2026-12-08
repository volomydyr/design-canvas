# Checklist: the canvases from the running app (snap.mjs)
Source: SKILL.md, "One command: the canvas generates itself"; SKILL.md, "7. Hand it over"; SKILL.md, "The Design System canvas"; SKILL.md, "Before you start"

For: every canvas, one per page, from nothing or again; `--routes` narrows it to one part. Not for: a round of comment fixes
(round.mjs) or an exploration (snap.mjs --explore). Every canvas starts from this command: the hook refuses one written by hand.
Before:
- A new canvas starts with one plain design question in chat, naming no time: the whole product, or one part (a page, a flow)?
  The whole app or most of it, in any words: the same message also asks, with the question tool when there is one, whether to build the Design System too,
  with its `--estimate` time, why (new pages built from the app's own parts come out better) and yes recommended; a yes is `--system-scope all` (SKILL.md, "The Design System canvas").
- The sample is settled before the first run: the fullest realistic data the project has. When it lacks what some screens need
  (finished months for a history screen), that same opening round asks it, never a later one after a finished run.
- One canvas per page, named as the app names it; several share one only when asked (`--together`); on an app with a main
  navigation a whole-app run makes one per destination plus First run. The reviewer's own app must be running: the check proves Open there, and without it the last line is `NOT READY`.
- The whole app is one run, a phone app too (it also starts from every state `project/states.swift` pins), never a page or tab per command; a slow machine only makes it longer. A web app or a phone app on its device is explored and photographed in one pass; `--two-pass` (explore, then photograph every frame) only to compare the two paths. Missing data, a narrow ask or a part reached by presses (a drawer behind a shutter, an editor that opens only as a dialog over another page) are `--routes` (a route keeps its query, so a pin that opens the part is a page of its own) and the explorer's flags, given to snap: `--start`, `--ready`, `--anchor`, `--skip`, `--depth`, `--presses`, `--per-page`, `--load-seconds`.
- A page that works only on the dev server: `snap.mjs --capture-from dev`, which writes `"captureFrom": "dev"` in settings.json (never by hand; `--reuse --port` for one run), nothing built, 4 lanes; `buildEnv` never turns development-only code on. A dev server started for the canvas logs into `design-canvas/rounds/`.
- A canvas for a redesign of existing screens is made with `--redesign` (it writes `redesign: true`) and carries every original
  unasked: serve the original app (the commit the redesign branched from) on its own port, name it in settings `apps`, and give
  each frame its original (SKILL.md, "The original beside a redesign") before the hand-over. Nothing moves to Exploration for it.
Right after:
- The first line names the server photographed and why (a build where the dev server was meant: stop, run snap with `--capture-from dev`). Then
  every blocker together (a production build at `appUrl`, memory, install lines it cannot add, an `answer` missing a field): fix
  them all, run again. Exit 5: one cause stopped a page's frames and the check was skipped; fix that cause.
- The last line is `READY FOR REVIEW` only when every check passes. The run ends with a short list, the agent's whole part:
  states no frame shows, frames that do not prove their words, pages it could not open, parts that do not render alone, names.
- When the explorer reached too little (a first-visit popup covering the page), fix what blocked it in `dismiss.json` and run
  snap again. Never declare its states by hand instead. The last lines count frames declared by hand and added by exploring,
  with the last run's: a jump the reviewer did not ask for is narrowed with the explorer's flags, never by hand.
- Hand over: `Canvas ready: <link>`, one link: the canvas list (`/design-canvas`) when the project holds more than one canvas,
  else that canvas (snap's closing link line); what is on it in design terms, the design decisions left, and states that could not
  be reached, said once in design words. Then start `wait-handoff.mjs --canvas <slug>` in the background (a `next:` line above
  the verdict prints it for each canvas no waiter listens to yet), unless the canvas mod listens in this session.
- One complete run: after READY FOR REVIEW nothing more runs until the reviewer asks. No richer sample, no rerun to improve,
  no line in the app to get past a capture fault (moving parts are held by the tool), no hand edit of the canvas list or a
  canvas file, no offer to fix the skill. A fault the skill cannot handle is one plain sentence of what the reviewer will not get.
Traps:
- Hand-written frames go after `...explored.flows`, never instead of it. The check fails a canvas missing an explored frame,
  and one whose last snap run ended `NOT READY` or never finished (the next snap names that run as interrupted).
- A canvas keeps its scope: `--canvas <slug>` with no explorer flag explores within it and prints it; new flags, other
  `--routes` or `--whole-page` widen it, deliberately, and that becomes the scope.
- A first delivery starts the reviewer at zero marks. File counts, ports, rebuilds, checks and refusals never reach the chat.
