# Checklist: an exploration round (snap.mjs --explore, explore-round.mjs)
Source: SKILL.md, "Build the round"; SKILL.md, "The loop after Hand Off"; SKILL.md, "Plan in chat, build on the go"

For: the exploration's generated canvas written from its question map and option files, then capture, check and serve.
Not for: the canvas's grouped screens and flows (`round.mjs --canvas <slug>`, a separate run, only when the reviewer asks
for it). Never declare an exploration's frames by hand: a new exploration is a map and option files.

Before:
- The planned sections were shown in chat in design words, with the `directions:` line (a new design or a restructure),
  and the reviewer's answer is recorded with `explore-map.mjs --go`: a first round refuses without it.
- Every option's requirement plan is whole (`explore-map.mjs --check`); the round refuses a missing or thin one in a second.
- `cases` lists every case the reviewer named, re-read from the request and the discussion, never from memory.
- Each direction was built and looked at on its own before the next, then all side by side (SKILL.md, steps 8 and 9);
  a first round with no number named has three different directions, never settings of one component.
- An exploration of a feature that already has a canvas takes that canvas's slug. `--replace` only when the reviewer says
  that canvas gives way.
- A comment asking for a change is fixed on its own frame and marked worked in the round itself:
  `--drain <id> --shown-on <id>:<frame>`. A note that asked something with no answer is refused until it is answered.

Right after:
- Read the last line; the check's verdict is carried into it. `ROUND CAPTURED` (exit 3) is not a failure: do what it says.
  After a capture it names each screen's sheet (today beside every option, `design-canvas/rounds/<slug>/sheets/`): open
  each with the Read tool, then write per option in `project/explore/<slug>/seen.json` what a person sees first and how
  its structure differs from today, and run `explore-map.mjs --canvas <slug> --seen` until `ROUND READY FOR REVIEW`.
- On a foldable a run photographs only the fold the phone is in: `ROUND CAPTURED: Unfold the phone, then run again` (or
  "Fold") means run again with `--device <the simulator held the other way>`.
- A line naming frames with no record of the files they draw means an edit does not retake them: `--only <them>` or `--all`.
- The hand-over goes per option: the new copy and, on a question that compares, what it no longer shows of today's screen.
- In chat, design words only: what is new, what changed, the decisions left. Nothing else on the canvas changes.
- After every round, start the waiter `wait-handoff.mjs --canvas <slug>` in the background (not with the canvas mod), unless your run must leave
  nothing running: then say in the hand-over that no waiter listens and give its command.

Traps:
- `ROUND FAIL` names each option's file and part: today's screen with small changes, a part changing almost nothing, a
  world kept from today or shared, a look the product lacks, unreadable or broken words, the craft check's `craft:` lines
  (cut text, the screen's edge, emoji, empty pictures, a direction not applied), a first round with no `--beside`.
- A note on an option about to leave holds the round until the reviewer approves what was done with it.
- Its capture, check and preflight claims cover only the exploration's own frames; another frame's stale claim is a note.
- A screen of another app lives only behind a switch, as a frame of a reference flow; one drawn beside the redesign is
  refused (an option photographed from the app that builds it is the one exception).
