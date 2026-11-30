# Checklist: an exploration round (snap.mjs --explore, explore-round.mjs)
Source: SKILL.md, "Build the round"; SKILL.md, "The loop after Hand Off"; SKILL.md, "Plan in chat, build on the go"

For: the exploration's generated canvas written from its question map and option files, then capture, check and serve.
Not for: the canvas's grouped screens and flows (`round.mjs --canvas <slug>`, a separate run, only when the reviewer asks
for it). Never declare an exploration's frames by hand: a new exploration is a map and option files.

Before:
- The planned sections were shown in chat in design words, with the `directions:` line (a new design or a restructure),
  and the reviewer's answer is recorded with `explore-map.mjs --go`: a first round refuses without it.
- Every option's requirement plan is whole (`explore-map.mjs --check`; with directions, three reference screens per page
  of its kind, a `pattern` per page, no two the same structure). `cases` lists every case the reviewer named, re-read.
- Each direction was built structure first, then look, alone, each screen checked against its beside picture, then all
  side by side (SKILL.md, steps 8 and 9); a first round with no number named: three directions, never one part's settings.
- Over several pages, the first round draws only the main page in every direction (the go keeps the rest in `later`).
- A feature that already has a canvas keeps that canvas's slug; `--replace` only when the reviewer says it gives way.
- A comment asking for a change is fixed on its own frame and marked worked in the round itself:
  `--drain <id> --shown-on <id>:<frame>`. A note that asked something with no answer is refused until it is answered.

Right after:
- Read the last line. `ROUND CAPTURED` (exit 3) is not a failure: open each sheet it names with the Read tool, write per
  option in `project/explore/<slug>/seen.json` what a person sees first and how its structure differs from today, and run
  `explore-map.mjs --canvas <slug> --seen` until `ROUND READY FOR REVIEW`. On a foldable, `Unfold the phone` (or "Fold")
  means run again with `--device <the simulator held the other way>`.
- Ready with pages still in `later`: hand this round over, then at once, with no question,
  `explore-map.mjs --canvas <slug> --next-pages`, its builders, and the next round.
- A round takes again by name the frames the last round refused, the frames that failed last time, and those named with
  --only <frame ids>; every other frame only when its files change; one line says which and why; --all still takes every frame.
- A look's own files (src/looks/*) are not part of a frame's stamp: after changing one, the next round retakes only the
  refused frames, or use --only.
- The hand-over goes per option: the new copy and, on a question that compares, what it no longer shows of today's screen.
  In chat, design words only. After every round, start the waiter `wait-handoff.mjs --canvas <slug>` in the background.

Traps:
- `ROUND FAIL` names each option's file and part: today's screen with small changes, a world kept from today or shared,
  a look the product lacks, unreadable or broken words, the craft check's `craft:` lines, a first round with no `--beside`.
- A refusal one fix in the option's own code does not clear, or one that says it is not because of the option's code, is
  a tool fault: tell the reviewer in one plain sentence and go on without those frames. Never edit, rebuild or reproduce
  the skill's tools or the canvas's runtime, and never script a browser to find out why.
- A note on an option about to leave holds the round; nothing else on the canvas changes.
