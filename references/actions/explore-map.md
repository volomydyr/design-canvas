# Checklist: a panel's next round or a removal (explore-map.mjs --next-round, --remove, --remove-frame)
Source: SKILL.md, "The loop after Hand Off"; SKILL.md, "8. Work the comments"; references/declaration.md, "A frame that leaves"

For: acting on the reviewer's likes, dislikes and words for one section after Hand Off. Not for: a section with no
verdicts (it stays as it is, and nothing is asked), or the end of an exploration (`--done`).

Before, pick by what the reviewer did:
- An option liked: keep exactly the liked options and refine them, and their plans in the map, against their comments:
  `--next-round <question> --keep <liked> --options <n>`. More options or variations only when the reviewer asks for
  them (`--asked-for-more`).
- Options drawn by option (one look across several pages): a new take of a liked option is a new option file in every
  page's folder whose `option` says `from: "<the liked option's id>"`, so it lands as a row in that option's section.
- Some options disliked, none liked: the disliked options leave and the rest stay as they are
  (`--next-round <question> --keep <the rest> --options <how many remain>`).
- Every option disliked: the section goes (`--remove <question>`).
- No verdict, but the reviewer said in chat which options go (a section of one option has no verdict buttons): `--next-round <question> --keep <what they kept | none> --options <n> --from-chat "<what they decided, in your words>"`; never a verdict recorded for it.
- One frame the reviewer's words remove: `--remove-frame <frame>` while it is still declared, then take it out of the
  declaration; its notes leave with it at the next capture, except a note that asked for the removal: `drain.mjs --removed`.
- A comment asking for more options: words or values (a name, a label, a number, a color) are listed in the comment
  box (`drain.mjs --ask-file`, `--options-file`, any number); what must be seen (a layout, a look) is a new section of
  different options. Other ways to do an option already seen: the question says `"variationsOf": "<question>/<option>"`.

Right after:
- `--remove` and `--remove-frame` list the notes and likes that sat on what leaves: tell the reviewer what happened to each.
- `--next-round` marks the panel's likes and dislikes as read, and the next capture clears them, so a verdict leaves
  without a drain.
- Refine each kept option's plan in the map; dropped options' plans sit in `plans.json` beside them, and `--restore` brings
  them back; `--remove` keeps the question in `question.json`.
- Then build the round with `snap.mjs --explore <slug>`, and start the waiter again after it.

Traps:
- A note on an option about to leave holds the round until the reviewer approves what was done with it.
- Nothing else on the canvas changes.
- "Remove this" means remove it from the canvas: never delete a route or component because a tile was cut.
- Nothing is recorded as an approval; any later instruction of the reviewer's is acted on at once.
