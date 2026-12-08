# Maintaining Design Canvas

How to change this skill safely. Read it before any change, then the private notes it points to at the end, if they exist on
this machine.

## What it is made of

| Folder | What lives there |
| --- | --- |
| `SKILL.md` | The procedure the agent follows. Every user-facing behavior starts here |
| `references/` | The longer how-tos `SKILL.md` points to (declaration, capture and comments, copy, traps, actions/) |
| `tool/` | The Node tools the agent runs: `snap.mjs` (one command for a whole canvas), `round.mjs`, `capture*.mjs`, `explore*.mjs`, `system-*.mjs` and `code-system.mjs` (Design System), `cleanup.mjs`, `serve.mjs` (the canvas server), `drivers/` (browser, iOS, Android), `ios/` (SwiftUI catalog, samples, later steps), `platforms/` |
| `core/` | The canvas page's source (React, Tailwind). It is built into `tool/app/dist/`, which is committed |
| `stubs/` | Code the installer adds to a user's app so it can be captured: `stubs/ios/DesignCanvas.swift`, `stubs/rn/`, the web runtime |
| `scripts/` | The installer (`install-canvas.mjs`) and its checks |
| `hooks/` | The mod: Hand Off starting Claude, and a notification when a round is ready (it draws no row above the prompt) |
| `tool/tests/` | Every test: unit, browser (`DESIGN_REF_PORT`), device and end to end |
| `tool/tests/design-reference/` | The locked look of the canvas: approved pictures and style values |

## Changing the canvas page (`core/`)

1. Edit `core/`, then rebuild the page: `node tool/app/build.mjs`.
2. Check the committed build matches: `node tool/app/build.mjs --check` must say `dist/ matches the sources`.
3. Run the core suite. It needs React and vitest, which a project carries and the skill does not:
   `CANVAS_TEST_PROJECT=<a project with react and vitest> node --test tool/tests/core.test.mjs`. Running vitest directly on
   `core/__tests__` misreports (files fail to load); use this runner.
4. Any visible change of the canvas's look changes the design reference. Show the change, get it approved, then relock:
   `node tool/design-ref/relock.mjs --port <free port>`, look at every picture it rewrote in
   `tool/tests/design-reference/`, and run `design-ui` and `design-reference` against it. Never relock to make a test pass.

## Tests

- Unit tests: `node --test tool/tests/<name>.test.mjs`.
- Browser tests (canvas page, design reference): run `npm install` in `tool/design-ref` once, and set `DESIGN_REF_PORT` to
  a free port. Without it they skip.
- Device tests need a booted simulator or emulator and its toolchain; `ios-e2e`, `android-e2e` and `flutter-e2e` say what
  they need at the top of each file.
- Before a release, run every file in `tool/tests/` on a frozen copy of exactly what will be pushed. A test that fails once
  under machine load and passes alone is load; anything else is a finding: read it, decide whether the product or the test
  is out of date, and fix the product unless the approved design really changed.
- A change to an approved behavior updates its test to the new design and keeps every behavior the test checked.

## Rules every change keeps

- Pictures are always at their true size and ratio, never scaled up or stretched. A cell's size comes from its own picture.
- Solid colors only on anything the skill draws (`solid-colors` test): no translucent text or icons, no dimming by opacity.
- The canvas never shows file names, "None" placeholders, empty labels, one-item groups, blank or placeholder pictures, or
  parts that show no data. When something has nothing real to show, it is listed with its reason, not drawn.
- "Hold to See Before" appears only when the picture really changed.
- Copy: buttons in Title Case, hints in sentence case, no period at the end of short copy, no em or en dashes, American
  spelling, "Claude" where the canvas names the agent.
- Comments in code say only what a reader needs, in neutral words; never quote a person or name who asked for something.
- Generic fixes only: a fix that works for one sample app by its names or words is not a fix.

## Trying a change before pushing

One folder is the source of truth: this repository's working copy. Daily use runs the plugin installed from GitHub; a
change is tried from the working copy in a session of its own, and pushed only once it works.

1. In a test project (never a real one with unsaved work), start Claude with the working copy loaded:
   `claude --plugin-dir <path to this repository>`. For that session only, it replaces the installed copy of the same name
   (Claude Code docs, plugins/loading, "Name conflicts").
2. After editing files, run `/reload-plugins` in that session to load the edits (or start a new session with the flag).
3. Run what the change touches for real (a canvas, a round, the Design System) and look at the result, then the tests.
4. Push only after it works (see Releasing), then update the daily copy: `claude plugin update design-canvas@design-canvas`
   and start a new session. Auto-update is off by default for this marketplace, so this step is needed.
5. Never keep a second copy of the skill in `~/.claude/skills/`: a skill there and the plugin's skill would both load.

`claude plugin validate <path to this repository>` checks the plugin's manifest before a push.

## Releasing

- Users install from this repository's `main` branch with `/plugin marketplace add volomydyr/design-canvas` and
  `/plugin install design-canvas@design-canvas`. There is no version number: every commit on `main` is a release.
- `main` holds only release commits. Work happens on a working branch; a release is one commit whose tree is the working
  branch's tree and whose parent is the current `main` (`git commit-tree <tree> -p <main>`), so the working history is
  never published. Then push that commit to `main`.
- Before pushing: scan the tree for personal names, home-folder paths and secrets; run the full test list; relock if the
  look changed; then prove the install: add the marketplace and install the plugin into an empty project and ask a fresh
  session whether it sees the skill.
- After a release, users get it by updating the plugin (or auto-update) and starting a new session; their projects catch up
  on the next run.

## Traps learned the hard way

- Serving or running a project with a different copy of the skill re-installs that project's hooks to point at that copy.
  Run a project only with the copy you mean.
- `capture-device.mjs` does not rebuild the app: after changing `stubs/ios/DesignCanvas.swift`, rebuild and reinstall the
  app before capturing, or the old runtime is what you test.
- When merging work from a copy of the tree, merge three ways against the exact snapshot the copy was made from. A copy
  older than that snapshot silently reverts newer files.
- The accessibility tree of an iPhone app includes text the person cannot see (covered windows, transparent tabs).
  Expectations and checks read only what is showing (`isShowing`, covered windows dropped).

## Private notes

Notes about this machine (folders, accounts, test projects, the decision history and open issues) live in
`.local/MAINTAINING-LOCAL.md`, which is never committed. Read it next if it exists.
