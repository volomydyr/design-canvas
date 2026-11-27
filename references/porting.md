# What the target project has to be, and what changes in it

## What the canvas assumes

- **The canvas runs beside the app, from the skill.** Its viewer is one prebuilt app (`tool/app/dist/`), served by
  `tool/serve.mjs` on its own port with the comments and pictures routes, reading only the project's `design-canvas/`
  folder. Nothing of it is copied into the project, so a project's CSS, Tailwind or React version never touches it.
- **A platform with an adapter, for the pieces the app compiles.** A web app (Next.js, React, Vue, Svelte, Angular or plain
  HTML) or a phone app (React Native, native iOS, Android, Flutter), read from the project's files (`tool/stack.mjs`;
  `platform` and `stack` in settings.json override it); anything else is refused at the install. The state pin, the Design
  System specimen page and an exploration's option page are written by the platform's adapter. On Next they are the pin in
  the root layout, `app/design-canvas/system/[set]/page.tsx` and `app/design-canvas/explore/[slug]/[question]/[option]/page.tsx`,
  and `capture-run.mjs` builds with `next build` unless `--build-cmd` and `--serve-cmd` (or `buildCommand` and
  `serveCommand` in settings.json) say otherwise. Everything else is the project's own running app.
- **React 18 or later**, for those pieces in a React app.
- **Node 20 or later, and npm.** The skill's own packages (Playwright for the capture and the check, esbuild for the
  screen list, TypeScript for the option check) are installed once inside the skill by the install, from its lockfile; a project needs neither. `check-install.mjs` prints
  `npm ci --omit=dev --prefix <skill>` when they are missing or stale. The capture's headless browser (about 100 MB to
  download) goes into Playwright's browser folder on the computer, shared with other projects; the full Chromium (about
  180 MB) is added only the first time a sign-in window opens.
- **macOS.** It is built and tested there; Linux should work for web apps but has not been tested yet. Windows is not
  supported: every tool stops at its start with one line saying so. iPhone apps need a Mac with Xcode.

## What the canvas is guaranteed not to touch

`check-install.mjs` proves it on every run:

- No copy of the canvas is in the project: no tools, no core beyond the three files the app compiles
  (`design-canvas/core/types.ts`, `system.ts`, `system-specimen.tsx`), no canvas pages or routes in the app beyond the
  specimen page and the option page.
- Those three files are byte for byte the skill's and import nothing but each other, React and Next. The canvas itself never
  reads them: the server and the screen-list loader use the skill's core, so the canvas has one appearance everywhere. An
  improvement to the core is made in the skill, so every project gets it, never in one target.

## The seams outside the folder

The canvas stays on this machine by default: the installer puts `design-canvas/`, its app folders and `.next-canvas/` in the
repository's exclude list (never `.gitignore`), so the developers' repository never receives canvas files or pictures. Canvas
files git already tracks are named with the command that untracks them; `install-canvas.mjs --share` opts a repository in
when the user asks for the canvas to be shared through git.

Every line the canvas adds to an app file is a **local line**: an added line, never an edited one, ending in a
`design-canvas:local` comment (only the comment's closing may follow the marker) or inside a `design-canvas:local begin` ...
`end` block (a comment line each), in the file's own comment syntax. A line that only mentions the marker is ordinary text.
The overlay (`tool/overlay.mjs`, installed into the repository's git folder) keeps local lines out of every commit and puts
them back after a pull, merge, rebase, switch or stash; a line that no longer fits is reported in one line and kept aside
until it is back. A pushed commit that imports the canvas, calls a pin helper or carries either token anywhere is refused,
naming the file and line (a canvas path in an ignore file, in prose or in a file a tool writes for itself, such as a cache or a
lockfile, is data and passes; a marker never does); only lines the push adds count, so a marked line the branch being updated already holds (a merge
brought it) is named in one line and passes. In a project with its own hooks folder, only the agent's pushes are checked
(traps.md, 53).

Written by the installer (in `src/app` when the project keeps its App Router there):

1. `design-canvas/project/flows.ts`, `states.ts` and `system.tsx`: the starters, only when they are not there yet, and
   `canvas-state-pin.tsx` beside them once a screen declares a state.
2. `design-canvas/settings.json`, only when there is none: the app's address when the dev script names its port, else empty.
3. `design-canvas/core/types.ts`, `system.ts`, `system-specimen.tsx`: the three core files the app compiles, rewritten by
   every install.
4. `app/design-canvas/system/[set]/page.tsx`: the Design System tab's specimen page, once `project/system.tsx` declares a
   set. It renders the project's own components, so it lives in the app. Never overwritten. Once an exploration's question
   map exists, the option page `app/design-canvas/explore/[slug]/[question]/[option]/page.tsx` too (an Expo Router screen in
   a React Native app), with `design-canvas/generated/explore.tsx` and `design-canvas/project/canvas-slot.tsx`.
5. The skill's own packages, inside the skill, when they are missing or stale (`npm ci --omit=dev` from its lockfile), and
   the capture's headless browser in Playwright's browser folder on the computer.
6. Nothing in `CLAUDE.md` or `AGENTS.md`. The rules for agents doing UI work come from the hook (item 7) at the moment of
   the edit, once per file per session, and an edit that adds an unmarked canvas line to an app file is refused with how to
   mark it. An older install's local block of agent lines (`design-canvas:agents`) is taken out on reinstall, the rest of the
   file byte for byte; a block the repository has committed is left untouched and named in one line.
7. Three hook entries in `.claude/settings.local.json` (two PreToolUse and one PostToolUse, all running the
   skill's `tool/hook.mjs` by its path on this machine, with the project named), merged in beside whatever is there. The file must be ignored by git: the installer checks,
   and adds it to the repository's exclude list when needed.
8. Local lines in the root layout (`<CanvasStatePin />` and its import, once a screen declares a state), the next config
   (`distDir: process.env.CANVAS_BUILD_DIR || ".next"`, and on Next 13 and 14 `swcMinify: !process.env.CANVAS_BUILD_DIR`)
   and `tsconfig.json` (`".next-canvas/types/**/*.ts"` and `".next-canvas/dev/types/**/*.ts"` in `include`, the two
   folders Next adds). A one-line `const nextConfig = {};` gets them as marked assignments after it
   (`nextConfig.distDir = ...`; in a `.ts` config only when the object is typed). A file with no place for a line of its own
   (a body tag holding its children on one line, a wrapped config, a one-line include) is left alone and the line is
   printed for the agent. Over an older install, its setup in the team's files is taken out first (traps 54).
   `check-install.mjs` names every one of these lines that is missing, in one run. For a round or a snap (`--working`), the
   kept names line and the tsconfig folders are notes, since the frames are still photographed. A snap names, in its first
   seconds and before it installs or builds anything, each line the install will add and each it cannot.
9. For a shared canvas only: the `.gitignore` lines for its scratch (comments, saved session, built share pages, `rounds/`)
   and the manifest line in `.gitattributes`.

Added by the agent, as local lines, as the installer's printout lists them:

10. **The chromeless-layout branch, for the specimen page.** However this project decides a route renders without app chrome,
    put `/design-canvas/system` in it, so each part is photographed alone. Most apps already have such a passthrough for
    standalone surfaces; use it.
11. **`flows.ts` with its `CANVASES` record**, written for real, never a placeholder.
12. **The review-only URL flags and pinned values** step 4 of the workflow adds to make states reachable. Prefer `steps`
    and `network` in the declaration where they reach a state; what is left reads `canvasStateId()` on a local line.
13. **Whatever the repo's own tooling needs to leave `design-canvas/` alone** (a linter override, a formatter ignore), only
    where that tool reads untracked files, because reformatting the three core files there breaks the byte-for-byte check.

An older install that copied the canvas into the project is moved out by the same install, with no flag: the tools, the core
beyond the three files, the share page, the tool's half of the README, a package.json and node_modules beside the canvas, and
the canvas pages and routes in the app (all but the specimen page). Each one is kept first under
`design-canvas/rounds/older-install/` at its project path; the canvases, pictures and comments stay byte for byte.

Hand-off notes for the developers are local lines too: `// design-canvas:handoff <what>, because <why>` on the exact spot.
At each push that sends commits (not a dry run) the pre-push hook lists them in one block (file:line, what, why), removes them
from the code, and keeps the list until an agent has shown it.

Write every seam this project needed into `design-canvas/README.md`, the project's own notes.

Outside the repo, one thing is kept on the machine: the signing key for parity records, beside
`~/.config/design-canvas/answers.json` (or `$CANVAS_ANSWERS_FILE`), shared by every worktree of the repo.

## Flags the scripts take, so nothing is hard-coded to one project

- Every tool reads the app's address, the saved session, the browser and the login route from
  `design-canvas/settings.json`, with no default port. `--url` overrides the app's address for one run, in every tool; the
  tools that talk to the canvas start or reuse its server, and `--canvas-url` names another one for one run.
- `capture-run.mjs --build-cmd` and `--serve-cmd` build and serve a project that is not Next.

## Nothing about the canvas is configurable

The canvas is its own app, so a project's CSS never reaches it: it brings its own stylesheet and font files
(`tool/app/dist/canvas.css`, `font.css`), and looks the same in every project. A project's settings say where its app runs and how to
capture it, never how the canvas looks.

## Deleting the whole thing

Run `node <skill>/tool/serve.mjs --stop` and `node <skill>/tool/overlay.mjs uninstall` from the project, delete every local line (`git grep -n design-canvas:local`), then
`design-canvas/`, the specimen page, the option pages and `.next-canvas/`, the installer's lines in the repository's exclude list, and the three
canvas hook entries in `.claude/settings.local.json` (each ends with `# design-canvas hook`). Nothing
tracked knows the tool exists. A shared canvas from an older install also has committed seams marked `DELETE WITH: the
design-canvas/ folder`; never untrack its folder while committed app code imports it (trap 35).
