# Checklist: ending an exploration (explore-map.mjs --done, --retire)
Source: SKILL.md, "The loop after Hand Off"; SKILL.md, "Explorations"; references/capture-and-comments.md, real-code mode

For: the reviewer says the exploration is done, in any words. `--done` prints the steps in one order; follow that order.
Not for: one section's next round or removal (`--next-round`, `--remove`).

Before `--retire`:
- When the reviewer says the exploration is done, say in one line, before they look at anything, that its tab stays
  until they approve its notes and which grouped screens show each fix; retire the moment they approve.
- Options built here and photographed on another project's canvas (the map's `verdictsFrom`) leave that canvas at the
  retire, and none comes back: it keeps only its own screens, and a screen of this app sits there only behind a frame's
  switch. The picks show only on this project's canvas of the real screens. `--done` says so in a step of its own: ask
  the reviewer in that result ("the designs leave the <slug> canvas"), never the mechanism, and retire once they agree.
- Every note waiting on the exploration's frames is worked and the reviewer approved it: `--retire` refuses while one
  waits, so none is lost or left without a frame. The exception is a note worked `--shown-on` one of the canvas's own
  screens: `--retire` hands it over, and the next capture moves it to that frame, to be approved there.
- Each pick is built into the app's own files, and the `CanvasSlot` lines `--done` names are taken out.
- The pick per section is its like. A section of one option with no verdict counts as picked. A section of variations
  and the section it came from have one pick: a like in either answers both; a like in each is asked.

Right after `--retire`, run the command it prints:
- On a canvas the exploration made: `snap.mjs --canvas <slug> --routes <pages>` declares and captures the canvas of the
  real screens (never written by hand), as a first delivery with nothing marked New.
- On a canvas the exploration joined, which keeps its own screens and their ids: `round.mjs --canvas <slug>` captures
  them again.
- Hand over in design words: what was built from each pick, and the design decisions left.

Traps:
- A real-code exploration that leaves the declaration keeps its base until its parity check passes, so the fold-in is
  still held to everything the original's screen did.
- Option files stay out of every commit, beside the screen they redesign, until the kept option is folded in and they
  are deleted.
- Never write the real screens' canvas by hand, and never retire with a note still waiting.
