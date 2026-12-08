# Checklist: an exploration round (snap.mjs --explore, explore-round.mjs)
Source: SKILL.md, "Build the round"; SKILL.md, "The loop after Hand Off"; SKILL.md, "Ask once, then plan and build straight through"

For: the exploration's generated canvas written from its question map and option files, then capture, check and serve.
Not for: the canvas's grouped screens and flows (`round.mjs --canvas <slug>`, a separate run, only when the reviewer asks
for it). Never declare an exploration's frames by hand: a new exploration is a map and option files.

Before:
- The plan passed `explore-map.mjs --print` and the go was recorded right after with `--go` (on React it writes the starters, refused while no saved font draws a character they need), no reply awaited: a first round
  refuses without it. The plans and the `directions:` line (a new design or a restructure) go out with this round's result.
- Every option's plan is whole (`explore-map.mjs --check`; with directions, three screens per page of its kind, content and job, each naming what it `lends`, a `pattern` per page, no two the same structure, a picture source where references rely on pictures). `cases`: re-read.
- Each direction built structure first, then look, alone, each screen against its beside picture, then all side by side
  (SKILL.md, steps 9 and 10), pictures and the reference home's signature visuals too, never skipped for time (spacing, overlap, a button over a keypad row, a control with no fill are caught here); a fault seen then is fixed in any direction and its look run again (every direction stays open until the hand-over); a first round with no number named: three directions, never one part's settings.
- `rounds: "all"`: every confirmed page in this round; `"parts"`: part 1 draws only the main page (the rest in `later`), and the next part's references, notes and plans are written while it builds.
- A new exploration gets its own canvas. It goes on an existing canvas only after you name that canvas to the reviewer and they say yes (`--ask-join`, then `--join`); `--replace` only when the reviewer says it gives way.
- A comment asking for a change is fixed on its own frame and marked worked in the round itself: `--drain <id> --shown-on <id>:<frame>`. A note that asked something with no answer is refused until it is answered; an unanswered `waits` question refuses the round.

Right after:
- Read the last line. `ROUND CAPTURED` (exit 3) is not a failure: open each sheet it names with the Read tool, write per
  option in `project/explore/<slug>/seen.json` what a person sees first, how its structure differs from today, whether
  it carries its references' pictures, and in `refs` where each cited reference's lend shows (none: drop that reference); run `explore-map.mjs --canvas <slug> --seen` until `ROUND READY FOR REVIEW`.
  On a foldable, `Unfold the phone` (or "Fold") means run again with `--device <the simulator held the other way>`.
- Ready with pages still in `later`: hand it over as "part K of N" with what follows, then at once, with no question,
  `explore-map.mjs --canvas <slug> --next-pages` (it refuses a page whose plan is not written, naming what it lacks), its builders, and the next round.
- A round takes again by name the frames the last round refused, the frames that failed last time, and those named with --only <frame ids>; every other frame only when its files change; one line says which and why; --all still takes every frame.
- A look's own files (src/looks/*) are not part of a frame's stamp: after changing one, the next round retakes only the refused frames, or use --only.
- The hand-over goes per option: the new copy and what it no longer shows of today's screen; a first round's also carries
  the plans (the `--print` text) and the product summary this run drafted, by what it says, never a file name. Design words only, nothing on how options are built. After every round, start the waiter `wait-handoff.mjs --canvas <slug>` in the background.
  A check's note (Impeccable's detector, a look check) is yours, never handed over: a deliberate pick kept and its note suppressed with its reason, a real fault fixed, a note on today's app outside the exploration never mentioned.

Traps:
- `ROUND FAIL` names each option's file and part: today's screen with small changes, a world kept from today or shared, a look the product lacks, unreadable or broken words, the craft check's `craft:` lines, a first round with no `--beside`.
- A refusal one fix in the option's own code does not clear, or one that says it is not because of the option's code, is
  a tool fault. The round leaves those frames out by itself (an option its page check refuses again by the same rule after
  its file changed, a frame the capture or the option check refuses not because of the option's code), goes on, and can pass;
  they reach the page as captured. Tell the reviewer in one plain sentence what the closing `left out of this round` line names,
  and that the check could not judge it. Never edit, rebuild or reproduce the skill's tools or the canvas's runtime, and never
  script a browser to find out why.
- After `ROUND FAIL` the reviewer's page keeps the last passed round. Never mark notes by hand then (`drain.mjs` refuses): run the next round with the same `--drain` and `--shown-on`, and it marks them once it delivers.
- A note on an option about to leave holds the round; nothing else on the canvas changes.
