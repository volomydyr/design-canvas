# Checklist: a review round (round.mjs, capture.mjs)
Source: SKILL.md, "5. Capture"; SKILL.md, "7. Hand it over"; SKILL.md, "8. Work the comments"; references/capture-and-comments.md

For: retaking the frames a batch of comment fixes changed, against the running dev server, never `next start` (the round stops in
seconds and names the dev command). Not for: proving a whole canvas (capture-run.mjs), a new canvas (snap.mjs), an exploration's own
frames (snap.mjs --explore); on a canvas an exploration joined, its own screens only when asked. A kit behind is reinstalled first.

Before:
- Work the batch, then run the round once: `--only <commented frames> --drain <comments worked>`. A `waits` question unanswered refuses it.
- Every frame changed since its picture is retaken too, named or not (`also retaking N frame(s)`); `--only` only adds frames.
- A fix in a hover, an open menu or a later step is worked where it can be seen: a frame that shows that state, `--shown-on c5:<frame>`.
- Only a question gets an answer. A note that asked something with no answer, in its current words or an earlier round,
  is refused by `--drain` until it is answered (`drain.mjs --ids cN --question-file <q> --answer-file <a>`).
- A frame that leaves the declaration with a note on it refuses the run unless `successors` names its new id.
- An `answer` gives every field its GraphQL operation selects (null is an answer; a variable `@include`, `@client` and `__typename`
  never required): the preflight refuses one that lacks a field, naming it. A rule name with no "/" and no such operation is a note.
- The capture is each frame's one open: a wrong step or claim is a failed frame on its own line. `--live` opens them first.
- The check's Open test reopens only frames whose route, steps or network rules changed; `--live-all` reopens every one.
- The Design System is retaken and checked only with `--system`, when the reviewer asks for it; on hold, never.
- `a long retake: N frames ..., about T`: tell the reviewer the count and the time; the round goes on, nothing to rerun.
  A memory stop names the fix; a saved-session stop names the sign-in command: run it, the reviewer signs in.

Right after:
- Read the last line: `ROUND PASS`, or `ROUND FAIL: <phase>` with the check's verdict, or `ROUND CAPTURED` (exit 3) when worked
  notes wait for a look: open the sheet it names, then run its drain, then its check. A canvas is never called ready while the
  check fails, or while a frame keeps an old picture (`still show the old one`, `failed their last capture`): fix it first. A FAIL naming `--remove-frame` (an option failing again): run it only on the reviewer's word.
  Exit 5: the capture stopped on one cause, named in its last lines, and the check was skipped: fix that cause.
- Look at the pictures and the contact sheet (before beside after, the changed box drawn): only eyes catch an overlay.
- The visual change report flags a frame changed outside the commented regions (or at all where nothing was commented): evidence,
  never a failure (trap 33): name those screens.
- `one change (<files>) reaches N screens: marked once, on <id>`: say that count in chat.
- On an exploration option, what today's screen shows that the option no longer does goes into the hand-over, per option.
- In chat, design words only: what changed on the canvas and the decisions left. Never commands, ports or checks.
- Restart the waiter in the background after every round: `wait-handoff.mjs --canvas <slug>` (not with the canvas mod).
- Read the hints, never stops: `N notes of this hand-off still unworked`, press targets the code lacks, the waiter's `next:` line.

Traps:
- `consumed` is the agent's word; approving is the reviewer's ("Approve", "Approve & Next" or "Dismiss"). Never delete or resolve one.
- Comments, changed screens (orange edge) and new screens (blue edge) walk the same review row, one kind at a time.
- Every browser is headless: never check a canvas through `open <url>` or a browser extension.
