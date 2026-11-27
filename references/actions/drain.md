# Checklist: marking notes worked or answering one (drain.mjs)
Source: SKILL.md, "8. Work the comments"; SKILL.md, "3. Write the declaration"; references/capture-and-comments.md

For: telling the canvas which notes are worked, naming the frames that show each fix, and answering a question a note
asked. Not for: reading comments (`--list`), or approving, reopening or writing one (the reviewer's, on the canvas page).
After a capture, `round.mjs --drain` and `snap.mjs --explore --drain` mark worked the notes whose pictures were already
opened; the rest end the round `ROUND CAPTURED`: open what it names, then run this drain, then the check it names.

Before:
- Only notes a Hand Off carried: `--ids` refuses any other; `--before-handoff` only when the reviewer asked in chat to look early.
- A note asking to remove its own frame: `--ids cN --removed` (an explorer frame leaves by it; a hand-written one first), never a move. It closes the note: no approval waits, so say in the chat which screen was taken out.
- Questions first, only where you would otherwise guess: every question of a send in one `--ask-batch <file>` call (JSON list of
  { id, question, options }, any number of options each); nothing is marked worked and no round runs until they are answered or you
  used `--ask-again` once; `--questions [--chat]` shows where they stand; `--chat-answer-file` records an answer given in the chat.
- The fix is on screen: each `--shown-on` frame was photographed after the note was written. A fix in a hover, an open
  menu or a later step names the frame that shows that state.
- The fix was looked at: each `--shown-on` frame's new picture, or the round's contact sheet that draws it, was opened with
  the Read tool since it was taken. A note is refused until then (exit 3), naming the file to open.
- A fix reaches every frame drawn from the same file: those frames were retaken too.
- Only a question gets an answer. A real question, a sentence ending in "?" (even with words after it), or an ask to
  explain ("explain" alone or as the last word) is answered with a fact from the code:
  `--ids cN --question-file <q> --answer-file <a>`, the question quoted word for word from the note or from an earlier
  round of a reopened one. A note that asks for a change, or to add an explanation to the screen, is worked without one.
- A note that asked something with no answer, in its current words or an earlier round, is refused by `--shown-on` until
  that question is answered.
- The answer goes through a file, never on the command line (its quotes or `$(` would run); `--all` only for a finished round.
- More options in a note: words or values go in its box (`--ask-file`, `--options-file`, any number); a look is a new section.

Right after:
- Each worked note waits in the review row for "Approve", "Approve & Next" or "Dismiss". `consumed` is the agent's word;
  approving is the reviewer's. Never delete or resolve one yourself.
- In chat, design words only: what changed on the canvas, never ids, commands or checks.

Traps:
- Only the canvas and the skill's commands write the comments: the hook refuses an edit there, a call to the comments
  server and any shell command that names the signing key. A review file changed outside the canvas is put back by the
  next read, with one line saying so.
- A verdict given in chat is recorded with `verdicts.mjs record`; verdicts are never drain work, because draining one
  deletes it.
- Never run an interactive test against the reviewer's real comment file.
