# design-canvas

An infinite canvas of every screen and state of an app, with the user flows drawn as diagrams and a comment layer that
hands an agent the picture of what you pointed at. It is not a page of the app: it is one prebuilt app inside the skill
(`tool/app/dist/`), served beside the project by `tool/serve.mjs`, and its look is fixed and the same in every project. The
agent knows the full procedure (the design-canvas skill); this file is the short version.

## Using it

- Start it with `node <skill>/tool/serve.mjs` from the project (`<skill>` is the folder the design-canvas skill is installed in,
  for example `~/.claude/skills/design-canvas`). It prints one link, the list of this project's canvases; each canvas is at
  `/design-canvas/<slug>` there. A second start prints the same link, and `--stop` stops it.
- Drag to pan, pinch (or Cmd or Ctrl and scroll) to zoom, `0` to fit everything, Cmd or Ctrl and F or K to find text on
  the tab in view.
- The tabs, in this order on every canvas: **Grouped Screens** puts similar states side by side; **User Flows** draws each
  journey with what the person did on every arrow; **Exploration** holds design options, and a canvas holding only options
  opens on it. The **Design System**, built only when asked for, is a canvas of its own, first in the canvas list, with
  its **Cleanup** tab beside it (each item answered Fix It or Keep As Is). The desktop, tablet and phone switch is always there. Every tab,
  canvas and device with nothing on it yet says what it would hold and how to ask the agent for it. The canvas list at
  `/design-canvas` has a field to find a canvas by name.
- **Open**, under every frame, opens the real page in the state the picture shows, signed in with the capture's saved
  session. The round switch beside it shows the original version of a redesigned screen, or says there is none.
- **Comment** (or `c`): drag a box around what you mean and type. **Hand Off**, there once something waits to be handed
  off, opens a menu: **Send to Claude** wakes the agent session waiting on this canvas, and says so only when one is
  waiting; **Copy** beside it copies the prompt to paste into any chat. When the agent has worked a comment and retaken
  the picture, the review row at the bottom walks you through it: Approve, Approve & next, or Dismiss with more feedback.
  New and changed screens are walked the same way, in one row for the whole canvas, across its tabs and devices.
- **Exploration**: options built in the app's own code, side by side and numbered, each with like and dislike.

## Commands

The tools live in the skill and run against this project: `<skill>/tool/<tool>.mjs`. The project is the git top of the folder
they are run from, or the one `--project <root>` names; its `design-canvas/` folder holds only its data. Every tool reads
`design-canvas/settings.json` (`appUrl`, `storageState`, `browserChannel`, `loginRoute`, `locales`, `allowWrites`, `apps`),
so none needs a port typed; there is no default port. `--url` overrides the app's address for one run, and the canvas tools
take `--canvas <slug>` (default `main`). The tools that talk to the canvas (the check, drain, round) start or reuse its own
server; `--canvas-url` names another address for one run. Each tool's last line is its verdict. On a canvas the explorer
built, the check fails until its last snap run ended READY FOR REVIEW and every frame the explorer reached is declared.

```bash
node <skill>/tool/snap.mjs [--routes /a,/b]                # the canvases, one per page, from the running app: explore, capture, check, serve
node <skill>/tool/explore.mjs --canvas <slug> --routes <pages>   # explore only (--start, --skip, --ready, --tablet, --phone); --help prints its usage; a run names --canvas or --routes, and without --routes it explores every page it can find
node <skill>/tool/system-generate.mjs --estimate           # the Design System's scope in parts and time; the answer goes to snap.mjs --system-scope canvas|all
node <skill>/tool/round.mjs --canvas <slug> --only <ids> --drain <comment ids> --shown-on <id>:<frame>   # a review round, against the dev server
node <skill>/tool/snap.mjs --explore <slug> --drain <comment ids> --shown-on <id>:<frame>   # an exploration round that marks the comments it worked, after its capture
node <skill>/tool/capture-run.mjs --canvas <slug>          # capture against a production build, to prove a canvas
node <skill>/tool/check-canvas.mjs --canvas <slug>         # the end-of-round check: PASS, or FAIL (<count>): <kinds>
node <skill>/tool/check-canvas.mjs --canvas design-system  # the Design System: every card it draws shows its pictures, and they load
node <skill>/tool/preflight.mjs --canvas <slug>            # the seconds-long checks of the declaration
node <skill>/tool/parity.mjs --canvas <slug>               # real-code explorations: what today's screen did and lost
node <skill>/tool/capture.mjs --canvas <slug> --only <ids> # capture named frames (changed frames by default, --all for every one)
node <skill>/tool/drain.mjs --canvas <slug> --list         # open comments in full (kind, note, earlier rounds); --ids c4,c5 marks them worked
node <skill>/tool/affected.mjs --canvas <slug> --ids c4    # other frames drawn from the same files
node <skill>/tool/verdicts.mjs check --canvas <slug>       # options with no like or dislike recorded
node <skill>/tool/option-lint.mjs --canvas <slug>          # an exploration's option files, refused when they would break the round
node <skill>/tool/explore-map.mjs --canvas <slug> --check  # an exploration's question map; --print for the chat; --next-round, --remove, --done (one order: notes approved, build, slots out, --retire, snap.mjs --canvas <slug>), --retire (refuses while a note waits on its frames, except one worked --shown-on the canvas's own screens, which the next capture moves there)
node <skill>/tool/wait-handoff.mjs --canvas <slug>         # wait for the reviewer's Send (run in the background); --now prints it at once
node <skill>/tool/components.mjs find "<what you need>"    # existing parts that fit; show <file>, state, audit (the Cleanup tab)
node <skill>/tool/system-capture.mjs --only <set id>       # photograph a component set for the Design System canvas
node <skill>/tool/review-build.mjs --canvas <slug> [--view explorations|flows|kinds] --live <review.json>     # build one view as a team page, seen beside its canvas first
node <skill>/tool/review-comments.mjs list --canvas <page> --file <review.json>   # read a team page's comments
node <skill>/tool/capture-sim.mjs --canvas <slug> --scheme <url scheme>     # an iOS Simulator app (macOS only)
```

A round captures against the dev server already running, which takes seconds. It opens each retaken frame once, in the
capture. `--live` adds the preflight's live pass, and the check reopens Open only where a frame's route, steps or data rules
changed. A whole canvas is proved against a
production build: `capture-run.mjs` builds into `.next-canvas` (`distDir: process.env.CANVAS_BUILD_DIR || ".next"` in the
next config keeps it apart from `.next`), serves it on its own port, captures and stops. Never build into `.next` while a
dev server is up.

An important action (a round, snap, an exploration round, drain, explore-map's round and fold-in steps, the team page, an
edit of a canvas file, question map or option) gets that action's checklist from `references/actions/` as context from the
hook, once per kind in a session and once more after each compaction; it is never stopped. A canvas command in a session
that has not loaded the skill since its last compaction is refused: a compaction keeps only the start of a loaded skill, so
the skill is loaded again after each one. The transcript is read backward from its end and stops at the last compaction;
what it found is remembered with the size read (`rounds/skill-sessions.json`, `rounds/skill-misses.json`), and later checks
read only what was added since.

An app behind a login needs a saved session. When the capture meets a sign-in page it stops within seconds and prints the
one command that saves it; then set `storageState` in `settings.json`. That file holds live tokens and is never committed.

## Where things live

Everything of the canvas (the viewer, its server, every tool, the core) lives once, in the skill. A project holds only its
data, in `design-canvas/`, and the few pieces its app compiles. The canvas stays on that machine: `design-canvas/`, its app
folders and `.next-canvas/` are in the repository's exclude list, so git never sees them. A project that shares its canvas
through git (an older install, or one opted in with `install-canvas.mjs --share`) commits what a teammate needs and
ignores the rest, as marked.

```
design-canvas/
  project/flows.ts      the declaration: every screen, its route, state, claims and flows; CANVASES names every canvas
  project/canvases/<slug>.ts   one canvas each, written by snap.mjs from the explorer's output
  project/states.ts, canvas-state-pin.tsx   how a screen is forced into a state (the pin, once a screen declares a state)
  project/system.tsx    the Design System tab's component sets
  generated/            the explorer's output, the Design System's sets and plan, the cleanup, the option registry
  project/explore/<slug>/   an exploration's question map and option files. Never committed
  project/parity-exceptions.json   real-code mode: logic that moved to another file, and where it is now, or that the reviewer
                                   asked to remove
  core/types.ts, system.ts, system-specimen.tsx   the three core files the app compiles (the screen list's types, the state
                        parameter, the specimen page), byte for byte the skill's, rewritten by every install; check-install
                        fails if one is edited. The canvas itself never reads them
  settings.json         this project's address, session, browser and locales. Never overwritten. Shared: committed
  dismiss.json          first-run and promo overlays the capture dismisses. Never overwritten. A new worktree's install
                        copies it from another worktree of the same repository when it has none. Shared: committed
  shots/<slug>/         the pictures, their small/ copies and manifest.json. Shared: committed, so a clone opens on real frames
  shots/_system/        the Design System tab's pictures. Shared: committed
  evidence/<slug>/      other systems' screenshots shown beside frames. Shared: committed
  review/<page>.json    the settings of one team page (url, owner, headings). Shared: committed
  comments/             <slug>.json, <slug>/<id>.png and .history (a git repo of every review write). Never committed
  rounds/<slug>/        replaced pictures, change reports, contact sheets, logs. Never committed
  rounds/server.json    the canvas server this project runs on (port, pid), with its log beside it. Never committed
  rounds/older-install/ every file an older in-app install copied into the project, moved here by the install. Never committed
  review/<page>/        a built team page (<slug>, <slug>--flows, <slug>--kinds) and its snapshots. Never committed
  auth-state.json       the saved login session. Never committed
```

In the app, and only once needed: the Design System specimen page at `app/design-canvas/system/[set]/page.tsx` (under
`src/app` when the app keeps its routes there), once `project/system.tsx` declares a set, and the option page at
`app/design-canvas/explore/[slug]/[question]/[option]/page.tsx`, once an exploration's question map exists.

## Lines in the app's own files

Every line the canvas needs in a tracked file (the pin in the root layout, `distDir` in the next config, the tsconfig
include, a pinned value read in app code, an exploration's `CanvasSlot` lines) ends in a `design-canvas:local` comment,
or sits between `design-canvas:local begin` and `end` comment lines. They are added lines only. The overlay (`overlay.mjs`, installed into the repository's git
folder) keeps them out of every commit and puts them back after a pull, merge, rebase or switch; a line that no longer fits
an updated file is reported in one line and kept aside. A push that adds canvas code is refused, naming the file; a canvas
line the remote already holds is named in one line and does not block. Where the repository's git hooks cannot be written,
the agent's hook is the push guard: any git command that mentions push is refused while any local branch or tag holds an
unpushed commit with canvas lines, naming where that commit lives.

An exploration's option files (the files its screens list in `source` that git does not track) are kept out the same way:
they go in the repository's exclude list, in a block of their own that follows the record the last canvas command wrote (the hook never loads the declaration), and a push that adds one
is refused. They live beside the screen they redesign until the kept option is folded in and they are deleted.

`// design-canvas:handoff <what>, because <why>` marks something the developers will need. At the next push those lines are
listed in one block and removed from the code.

## Deleting it

Run `node <skill>/tool/serve.mjs --stop` and `node <skill>/tool/overlay.mjs uninstall` from the project, then delete:

- every local line: `git grep -n design-canvas:local` lists them (the root layout's pin, `distDir` in the next config, the
  tsconfig include, any review-only flag)
- the `design-canvas/` folder, `.next-canvas/` and, when they exist, the specimen page
  `app/design-canvas/system/[set]/page.tsx` and the option pages under `app/design-canvas/explore/` (under `src/app` when
  the app keeps its routes there)
- the installer's lines in the repository's exclude list, and the three canvas hook entries in `.claude/settings.local.json`
  (each runs the skill's `tool/hook.mjs` and ends with `# design-canvas hook`)
- for a shared canvas, the canvas lines in `.gitignore` and `.gitattributes`, and anything marked `DELETE WITH: the
  design-canvas/ folder`
