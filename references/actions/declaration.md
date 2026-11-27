# Checklist: editing a canvas file or the canvases list (project/canvases/<slug>.ts, project/flows.ts)
Source: SKILL.md, "3. Write the declaration"; SKILL.md, "One command: the canvas generates itself"; references/declaration.md

For: what the explorer could not reach: pins, data answers, frames beside what snap generated. Not for: a new canvas
(snap.mjs writes it; the hook refuses one written by hand), an exploration's frames (the question map and
`snap.mjs --explore`), or states the explorer missed because something blocked it (fix `dismiss.json`, run snap again).

While editing:
- Hand-written frames go after `...explored.flows`, never instead of it. A hand-written frame that shows the same state as
  an explored one (same address, same number of presses) stands for it with `explored: "<explored id>"`.
- `expect` text is chosen from the rendered page, never from the label; `expectMissing` for an empty state. No two screens
  resolve to the same address and state. Labels use the product's words.
- `steps`: at most twelve; a target is a control's exact accessible name or `css=<selector>`, never `text=` or `role=`.
- `network` reaches loading, failed and empty states; a capture never writes by default. A frame whose rule answers an
  empty list declares `expectMissing` (what the page shows only with rows), or the preflight refuses it.
- A pin's app code reads the state with `canvasStateId()`; a photograph-only change is gated on `canvasCapturing()`, never
  on the address, which Open carries too (the hook refuses a local line that reads it directly).
- A frame with a note on it stays declared until the reviewer approves the note. A renamed frame names its new id in
  `successors` so its comments follow; a frame gone with a note and no entry refuses the run.
- A screen of another app lives only behind the switch: a frame of a reference flow (`reference: true`, `app`), named by
  the frame it stands behind with `redesigns`. One drawn beside the redesign is refused. On a phone, `apps.<name>` is that
  app's `simulator` block (`bundleId`, `driver`, `metroPort`, and `worktree` for rn-probe), never an address.
- A redesign's canvas declares `redesign: true` and carries every original unasked: each frame names its original (built from
  the frame: same route and data, the original's own steps) or `null` for a new screen. A frame that says nothing is refused.
- `redesigns: null` records that the original app has nothing like the frame. A link is never dropped silently: a frame
  that had one and drops it fails the capture; a wrong link is dropped with `dropsOriginal: "<the id it had>"` beside it.
- A step outside this app is an explanation frame (`explain`, no `route`), never a mimic of a third party's page.
- A user flow is connected by actions: an edge label starting with "When" is a condition, anything else is a press; no
  back edges. States, variants and versions belong in grouped screens.

Right after:
- Run the round (`round.mjs --canvas <slug>`): it retakes every frame this edit changed. Look at the pictures.
- Open is derived: no frame carries a hand-written Open.
