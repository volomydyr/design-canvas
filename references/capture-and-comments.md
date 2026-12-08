# The capture pipeline, and the comment layer

Both already work. This file says what each is supposed to do, so that when one misbehaves you can tell, and so that
nobody simplifies a step whose reason is not obvious.

---

## The capture pipeline

The whole difficulty is when to press the shutter. A page photographed a moment too early is half loaded; a page caught
mid-animation is a design that never existed; and either one on a canvas is a lie the reviewer cannot detect.

### Where the list of screens comes from

From the declaration, `project/flows.ts` and the canvas files it imports (`project/canvases/<slug>.ts`), read in process by `screensFor` in `dump-screens.mjs` (bundled with
esbuild, variants expanded). No server is needed to know which screens exist, and a stale snapshot cannot exist.

### Which server: the dev server for a round, a build to prove a canvas

- **`round.mjs` captures against the dev server already running at `appUrl`.** That is what makes a round take seconds,
  and it is the normal loop. When nothing answers at the address, the round, `capture.mjs` and `check-canvas.mjs` each
  stop in one line before any browser or lane starts.
- **`capture-run.mjs` captures against a production build**, and it is how a whole canvas is proved for a review.
  `next dev` compiles each route on its first request inside the capture's own load budget, so under several pages at once
  a different set of frames comes back blank each run. A build serves the same frames repeatably.

`capture-run.mjs` builds into its own folder (`--build-dir`, `.next-canvas` by default, passed as `CANVAS_BUILD_DIR`),
sets `NEXT_PUBLIC_CANVAS_PINS=1`, serves the build on its own port (3055, or the next free one; `--port` names another, and the run stops when that one is
busy), waits until the server answers (a server that exits first is reported at once, with its last lines), captures,
stops the server and prints what each phase cost. `--build-cmd` and `--serve-cmd` (with `{port}`), or `buildCommand` and
`serveCommand` in settings.json, replace the Next commands; a Next build gets `--no-mangling`, so the capture can name the
components a frame draws. It never reuses a server it did not start unless `--reuse` says so, because a leftover `next start` keeps
serving the bundle it was started with and the capture would photograph the previous build. Every other argument goes to
`capture.mjs`, and the exit code is the capture's.

Three keys in settings.json shape this run, and snap's in the same way. `"captureFrom": "dev"` is for pages that work only in
development, and is written by `snap.mjs --capture-from dev`, never by hand: nothing is built, and the dev server running at `appUrl` is warmed and captured 4 pages at a time, as
`--reuse --port <its port>` would. `"buildEnv": { "NAME": "value" }` gives the build, and the server it starts, extra variables.
`NODE_ENV` is set by the canvas, never by `buildEnv`. A Next build is a production build (`NODE_ENV` is `"production"`, so code
gated on it stays off). A Vite build (React, Vue or Svelte outside Next) is built in development (`--mode development`,
`NODE_ENV` `"development"`, names not minified), because only a development bundle records which component drew each element.
`captureFrom: "dev"` is what shows a page that works only on the dev server. `"memory": { "buildHeapMb": 10240 }` starts the build with that
heap. Without it the build uses node's default, and a build that runs out of memory is built once more with a larger heap
(half the machine's memory, or twice the heap that failed), in one line naming the setting that makes it the start.
`"memory": { "serverLimitGb": 12 }` sets the size above which an app server is named in one line, for an app whose server is
simply big; a server's size never stops a run (only a machine short of memory does, after the run opens fewer pages and
waits), and only a server the run started itself is restarted, when that would make it smaller (sizes kept per port in the
git-ignored `design-canvas/rounds/server-memory.json`).

`distDir: process.env.CANVAS_BUILD_DIR || ".next"` in the project's next config is what keeps the two builds apart.
Without it the variable is ignored, the build overwrites `.next`, and it takes down the dev server the reviewer is using.

By hand, for a project that needs the steps separately:

```bash
CANVAS_BUILD_DIR=.next-canvas NEXT_PUBLIC_CANVAS_PINS=1 npx next build
CANVAS_BUILD_DIR=.next-canvas npx next start --port 3055
node <skill>/tool/capture.mjs --canvas <slug> --url http://localhost:3055 --no-warm
```

Two things that bite:

- **A `NEXT_PUBLIC_*` flag is inlined at build time.** A build without `NEXT_PUBLIC_CANVAS_PINS=1` compiles the pin gate to
  off, and every pinned state becomes the route's default while the frames still claim the special case.
- **Never build into `.next` while a dev server is up.** They corrupt each other, and it surfaces as
  `TypeError: Cannot read properties of undefined (reading 'call')`, which reads like an app bug.

And capture on a quiet tree: a dev server recompiling under another agent's edits returns blank pages (trap 9).

### Before the pipeline: the declaration is checked, the comments are placed

Before any browser exists, every screen's steps and network rules are validated (an unknown step type throws with the
screen and the position, exit 2), and comment integrity runs (`comment-integrity.mjs`): a frame that left the declaration
with a note on it (read or not, worked or not) refuses the run, with the frame and the ids named and nothing touched,
unless `successors` names its new id (a rename) or the note leaves with an exploration (`explore-map.mjs --remove` or
`--remove-frame`, or a worked note that `--retire` hands to a screen it was shown on). See `references/declaration.md`, "A frame that leaves".

### What must be true before the shutter, in order

0. **Done.** The screen's `steps` are pressed (`steps.mjs`, shared with the check's Open pass) and the page is given the
   settling it got on load. Everything below is about the page after them.
1. **Not lazy.** Every `loading="lazy"` image is switched to `eager` and every `decoding="async"` to `sync`, in every
   document, as each image is added (an init script watches every document).
2. **Loaded.** `readyState === "complete"`, non-empty body text, fonts loaded, and every image that will be in the shot
   complete, recursively in every same-origin frame with a real `src`. 45 second timeout, recorded as `neverLoaded`.
3. **Data in.** No fetch or XHR in flight for 400 ms, at most 10 seconds (a note, never a failure, when it cannot be
   quiet). A request held open for the life of the page (a subscription, a stream) stops counting after 6 seconds and is
   learned for the run. Held requests are not counted. `--no-network-wait` switches this off.
4. **Settled.** No document changed for 400 ms, for at most 1200 ms; again after the steps and after a resize. Loading
   placeholders (`[aria-busy]`, `[data-loading]`, `[data-skeleton]`, `.animate-pulse`, a class that names a skeleton) are
   waited out, in the page and in every frame it mounts, except on a loading state (`loading: true`, or a frame whose
   `network` holds the request they wait for); an `animated` frame waits for them six seconds at most.
5. **Finished.** Endless animations are paused first, so the wait for the rest can end; then every frame waits for nothing
   running, 9 second timeout. Motion is allowed to finish rather than disabled, so the picture is the design the animation
   was taking the page to. `prefers-reduced-motion` is not set, because that would capture a different product. Endless
   animations are counted into `pausedMidFlight`, a note worth reading (trap 11). An element carrying `data-canvas-busy` is
   waited for too, up to 9 seconds.
6. **Frozen.** A stylesheet in every document pauses animations and transitions and hides the caret; the
   active element is blurred; scroll-driven reveals are forced into their revealed state (trap 10). Every video, in every
   document, gets up to five seconds for its first frame and is paused at the start, so an unchanged page draws the same
   picture on every capture.
7. **True.** Every declared claim is looked for on the frame's own surface (`SURFACE_TEXT` in `steps.mjs`) in every
   document, re-read for up to 25 seconds; `expectSelector` too. A pinned frame first waits for `data-canvas-pinned`, and a
   timeout there is a claim of its own naming the pin (trap 19). A state the states file does not have (the mark reads
   `unknown`, or the page logs "Unknown pinned state") fails the frame at once and keeps its previous picture; a new frame
   gets no picture, because the default under a state's name is a wrong picture. The preflight names such a `state` first. A screen's network rules must have been asked for.
8. **Stable.** Two consecutive captures byte for byte identical, up to 5 tries 600 ms apart, every animation finished before
   each, so a surface that mounts between two shots is drawn finished. A page still loading or moving cannot produce the
   same bytes twice. `animated: true` accepts one shot, and where its tries differ is what moves on its own: the change
   report leaves that box out, so a recapture where only the animation moved is identical and never waits as changed.

### How big the picture is

One viewport, unless the frame asks for `fullPage: true`. Then the height is the taller of what the window scrolls and what
the page's main inner scroller hides, the whole page above 1.1 viewports, capped at 8000px. A frame with a dialog, sheet,
menu or popover open is one viewport whatever it asks. The explorer writes `fullPage: true` only on a one-page app's states that show the page
itself, never on one with a dialog, sheet, menu or popover open, so the capture's note that a frame asks for the whole page
while a surface is open appears only for a frame declared that way by hand. A canvas explored before this keeps `fullPage` on
those states, and the note for each, until its page is explored again: when the page's code changes, or with `snap.mjs --all`.
Those states are then photographed once more because their declaration changed, and their pictures come out as before. A long shot whose deepest visible element sits within one viewport goes
back to one screen. A frame with `scopeWords` is cropped to the part of the page that holds them. The
canvas draws each frame at the size it was captured at, and zoomed out it draws the quarter-scale copy in `small/` while
that copy has at least as many pixels as the frame takes on screen.

### A run

- **Lanes.** Six frames at a time in one browser, eight under `capture-run.mjs`. `--lanes <n>` (1 to 16, or
  `CANVAS_LANES`; `round.mjs` and `capture-run.mjs` pass it on) runs fewer for a dev server that cannot carry six pages.
  Every frame proves itself on its own, so the number changes how long a run takes and nothing it says.
- **One pass on the web.** snap explores a web app and photographs it in the same pass: the explorer takes each state's
  picture where it stands, with the capture's own shutter (settle, claims, the cover check, a retake on the spot), and stages
  it in `rounds/explored/<slug>/`. The capture then adopts a staged picture once, only when its address, scale and stamp match
  the frame exactly, and photographs the rest itself (the run says how many it adopted); a frame that already shows an adopted
  picture is photographed for real on the next capture. `snap.mjs --two-pass` explores first and lets the capture photograph
  every frame, the path used before (`--no-adopt` on a capture run). A phone app driven on its device runs the same way: the
  device explorer photographs each state reached by a fresh open and its own steps, and the device capture (`--adopt`, passed
  by snap after a one-pass exploration) judges and adopts those pictures. On an iPhone app one XCUITest runner serves the whole
  snap run; a tool whose handed runner does not answer starts its own. Comment rounds photograph in the capture.
- **Failed frames first.** In an agent's session, in a project whose hooks the install wrote, a frame the last capture
  failed stays on record (`rounds/<slug>/last-run.json`) until a capture of it passes, and every capture takes it too,
  first, before what it was asked for (`--only`, the changed frames or `--all`); if it fails again, the run reports it and
  it stays on record (`capture-gates.mjs`). `--first <ids>` puts named frames at the front by hand.
- **A second pass, alone.** A frame that fails in the lanes is shot again by itself after the lanes drain, and the run
  names the frames that needed it. A frame refused only for an edge origin keeps its previous picture at once.
- **The kit first.** A round, and a capture run on its own, compares `design-canvas/core/` with the skill's first and runs
  the installer when it is behind, as snap does; `capture.mjs --plan` only reads.
- **Final failures are not retried**: a step that cannot be done (listed apart as `frame(s) whose steps could not be done`)
  and an image that finished failing (`images.broken`, a dead file). A failed step gets one second pass alone when its
  declaration is unchanged since its steps last passed, or when the frame is new and the app is a dev server (it may still
  have been compiling the page); on a production build a new frame's failed step is final at once, as is one whose
  declaration changed.
- **The focus.** The capture blurs every document before the shutter. A frame whose claims the blur takes (a list open only
  while its field holds the focus) is retaken once alone with the focus kept, so `focus:` is only for a typing frame that
  needs the caret at the end.
- **A failed shot never replaces a picture that worked.** If it fails the second pass too, the previous picture and its
  manifest entry are kept, what the page drew is written to `rounds/<slug>/failed/`, and the failure line names that file. A screen with no previous picture is written anyway, with the failure
  recorded, and the canvas leaves it out: the reviewer never sees a frame whose capture failed (`withoutFailed`), while the
  capture and the canvas check name it to the agent until a capture of it passes.
- **A picture of a page that did not arrive is kept out**: a new picture under 40 percent of the old one's bytes, from a
  page with under 30 characters of text (a white page, a route's loading skeleton), is held for the second pass and then
  refused; the old picture stays and the run fails naming both sizes (`shot-guard.mjs`; `sparse: true` for a page that is
  this empty).
- **Time.** The run ends with `time:` for its own steps and `time in frames, summed:` for each wait, so a slow run names
  the wait that made it slow.
- **`--only <id>,<id>`** recaptures named screens and merges the manifest rather than replacing it. The frames it does not
  name are not checked, and the run says so; `recapture.mjs --plan` says which are out of date.

### Login, sessions and browsers

- **A saved session.** The capture browser is a fresh profile, so an app behind a login photographs its sign-in page. The
  person signs in once, in the window `node <skill>/tool/sign-in.mjs` opens (the agent runs it). Every tool then reads it from `storageState` in
  `design-canvas/settings.json` (or `--storage-state`, or `CANVAS_STORAGE_STATE`). The file holds live tokens: it is
  gitignored, and the agent never reads or prints it. A session the app keeps in localStorage is saved per origin; the
  capture gives its own port the entries saved for the same host on another port. Open uses the same session: every
  frame's Open goes through the canvas server, which sends the saved cookies for the app's host with the opened page and
  sets them in the browser, so a reviewer's browser that never signed in lands signed in. It does so only for a page load started from the canvas: a
  link or form from another site, or a script's request, reaches the app signed out.
- **The login probe.** The first real page is opened before anything else. A landing on a sign-in route (a path named
  login, sign-in, sso or the like; `--login-route` or `loginRoute` names another) ends the run with exit 2 and one line
  naming the sign-in command (tool/sign-in.mjs). When a blocked write came before the redirect (an app that checks its session
  with a POST), the line names that request and `allowWrites` instead. `--no-login-check` is for a canvas whose first frame
  is deliberately behind a redirect.
- **Signed out while exploring.** With a saved session set, an explore whose pages all went to the sign-in page (or whose start page did) ends on one line starting `signed out:`: the request the write guard held while they loaded, by method and path, and the exact `"allowWrites": ["<path>"]` to add when its name or body says it only checks the session (verify, session, me, refresh); otherwise it sends you to the app's code first. Nothing is let through until it is listed. snap puts that line first in its closing list and ends NOT READY. A change to a setting that changes what a page shows (allowWrites, allowReads, storageState, storage, clock, loginRoute, the browser, buildEnv) explores every page again, said in one line.
- **A browser or context failure never prints the session.** Launch and context errors are printed as their first line,
  with every cookie and localStorage value from the file scrubbed out. Exit 2.
- **Video needs real Chrome.** Bundled Chromium has no H.264 codec, so MP4 players photograph as error boxes.
  `browserChannel: "chrome"` (or `--browser-channel chrome`, or `CANVAS_BROWSER_CHANNEL`) launches the installed Chrome.
- **A browser a tool opens is always closed**, however the tool ends, a SIGKILL included (`browser-lifecycle.mjs`, trap 37).
  A new tool launches through `launchBrowser` in `browser-guards.mjs`.

The check reads the same settings and variables as the capture, so one project setting serves both.

### Recapturing after a change

Changed-only is the default; `--all` captures everything. A comment goes stale only where its frame's new picture
differs from the one it was drawn on (`markStale` in `comment-integrity.mjs`); stale says the picture moved under the
outline and changes no queue.

The mechanism is a **stamp** on every shot: a content hash of every project file the screen's `source` entries reach
through their imports (`closure.mjs`: relative specifiers and tsconfig `paths` aliases), the file that implements its
pinned state, the global inputs no import reaches (the Tailwind config, the global stylesheet, the pin adapter, the slot), and a
hash of the screen's own declaration (url, state, claims, focus, viewport, device, edge origins, `fullPage`, `scopeWords`,
the app it is taken from, steps, network rules; not its label, note or kind).
A screen is recaptured when any of that differs, when it has never been captured, or when its shot has no stamp. Hashes,
not timestamps or git: an mtime changes on a checkout, and git cannot see an uncommitted edit. A run that captures nothing
says so in under a second. A file's local lines (`design-canvas:local`, one line or a `begin` ... `end` block) are left
out of the hash a frame that asks for no option is judged by, so placing or removing an exploration's slot lines retakes
only the frames that draw an option.

A frame taken from another app (`app`) is stamped by its declaration alone: no file of this project draws it, so an edit
here never retakes it. A change in that app or its data is retaken with `--only` or `--all`.

Every capture, a changed-only one included, prunes the shots of screens no longer declared and says which.

### When the pictures are recaptured

Never behind the reviewer's back. A picture changes only in work somebody asked for:

- **A snap.** `snap.mjs` captures what changed since its last run, or everything with `--all`; `snap.mjs --explore` does
  the same among the exploration's own frames only (`capture.mjs --within`).
- **A round.** `round.mjs` captures the frames it names, or the ones whose stamp changed.
- **Sharing.** `review-build.mjs` photographs again what changed before it reads a picture (`--as-is` skips that), and
  stops when a frame on the page cannot be photographed. The page it builds is then opened in a browser beside the canvas,
  and no publish call is written until both screenshots exist and the page draws all of its data.

Opening a canvas refreshes nothing. Every `capture.mjs` holds a lock per canvas, so two captures of one canvas never write
beside each other.

### The manifest is the receipt

Chromium's `Page.captureScreenshot` over CDP, WebP at quality 92, with a quarter-scale copy in `small/`.

| Recorded                                   | Fails the run when                                                                   |
| ------------------------------------------ | ------------------------------------------------------------------------------------ |
| `claims: [{ claim, met }]`                 | any `met` is false: "captured a page that does not have …"                           |
| `stable`, `tries`                          | two captures never came out identical (not for `animated`)                           |
| `bytes`                                    | under 6000: "the picture is N bytes, which is a blank page"                          |
| `images: { shown, empty, broken }`         | an image still arriving; `broken` (finished failing) is listed apart                 |
| `origins`                                  | an edge origin resolves to nothing, to several places, or outside the picture       |
| `today`                                    | never; it remembers each frame's `redesigns` link                                    |
| `controls`                                 | never; the visible controls and short labels, an option is compared with the original by them |
| `parts`, `copies`, `drew`                  | never; the Design System parts the picture draws, the controls drawn by hand instead, and which component drew what (`drawn-parts.mjs`) |
| `network`                                  | never; how often the page asked for each of the frame's data rules                   |
| `pausedMidFlight`                          | never; a note                                                                        |
| `hash`, `stamp`                            | never; staleness and changed-only selection are computed from them                   |
| `bases` (manifest level)                   | never; per exploration, the commit and files of its first capture, for `parity.mjs` |
| `w`, `h`, `wholePage`, `small`, `url`, `capturedAt` | never; they are the receipt                                                          |

**The visual change report.** After the last frame, every re-photographed frame is compared with the picture it replaced
(`visual-delta.mjs`): the percent of pixels that differ, the percent outside the regions of the comments on that frame,
and the box that holds every change. A frame is flagged when it changed outside what was commented on, or at all where
nothing was, above `flagPct` in settings (0.5 by default). A flag is evidence, never a failure. It writes `delta.json` and
the replaced pictures to `--delta-out <dir>` (default `design-canvas/rounds/<slug>/latest/`), which the contact sheet is
built from; `--no-delta` skips it. A round that did not pass is continued by the next `round.mjs` run in the same folder, so
a retry still compares with the pictures the round started from, never with its own first attempt (`--keep-originals`); a
round that passes removes the `open` mark from its folder and the next run starts a new one.

**What an option no longer shows.** For every exploration frame that declares `redesigns`, the capture compares the
controls and short labels its picture recorded with those of the original screen and lists, per option, what the original
screen shows that the option does not. An original screen whose picture predates the list is captured once along with the option.
`round.mjs` prints the list at its end and `capture.mjs` in its `next:` lines; it goes into the hand-over, per option, so a
restructuring option cannot drop a control unseen.

**Real-code mode.** The first capture of an exploration records its base in the manifest (`bases`): the commit checked
out then, the code files its `original` reached, and its mode. A real-code exploration that leaves the declaration keeps
its base until its parity check passes, so retiring it in the same edit as the fold-in still checks the fold-in. The
preflight runs the check for every real-code exploration (the round runs `parity.mjs` itself under `--no-preflight`): each
unit of those files at the base, from the TypeScript AST, must still be in the same file. A unit is a statement or a
condition header with the markup cut out, a condition in the markup, a handler, a prop bound to an expression, a form
field's name, a door (a link's target, a navigation, a dialog or form rendered), a translation key or its default copy.
Units count as a multiset, so one of two identical gated controls going is a loss; keys and copy only have to be present.
When a pull, merge or rebase run by the agent brings the developers' commits to those files, the hook moves the base to
the pulled commit after the command and says so in one line; the designer's own commits never move it. For commits that
arrived another way, `parity.mjs --canvas <slug> --exploration <id> --base <commit>` moves it by hand.

### The check's live Open pass

Every frame's Open button is re-proved in the reviewer's own app, and each visit asks the dev server to compile a route, so
by default the pass visits only the frames the capture re-photographed since their last clean live visit, and any frame
last proved on another address of the app, by an older check or with another camera clip, or never proved. The capture writes them to
`design-canvas/rounds/<slug>/live-unproven.json`, and a clean visit takes a frame off. `--only a,b` visits those;
`--live-all` visits every frame, for proving a whole canvas; `--live-later`, on a React Native app only, visits none until a
check can open them. It says how many it left alone. Never restart the reviewer's
dev server to clear its memory: a restart breaks the hot reload of the tab they are looking at.

### A native app: the iOS Simulator and the Android emulator

For a phone app (React Native or Expo, native iOS, Android with Compose or Views, Flutter) the web target photographs the
wrong thing: bottom sheets, safe areas and the keyboard are absent or different. `capture-device.mjs --canvas <slug>`
(`capture-sim.mjs` is its older name) photographs the app running in the iOS Simulator, on macOS only (`xcrun simctl`), or
in the Android emulator (`adb`), and snap runs it, with `explore-device.mjs` for the states. Boot the simulator or emulator
and start the app yourself (the platform's adapter builds, installs or reloads it before a snap where it can), and name the
phone once in `design-canvas/settings.json`: `"simulator"` for the iOS Simulator, `"emulator"` for the Android emulator
(`{ "driver", "device", "app", "settle", "devices" }`, the device an AVD name or an adb serial); `--platform ios|android`
picks one when both are set. A run uses the simulator named there, else the booted one; `"simulator": { "own": true }` makes
the project a simulator of its own on the next run (one more simulator in the list, and its disk space), worth it only when
another session drives the same phone. The app is reached through a driver that reads its tree, so the claims are checked as on the
web. An app reached only by its links (`"simulator": { "linkBase": "exp://127.0.0.1:<metro port>/--" }` for Expo Go, or
`"<scheme>://"` for a built app) has each screen's `route` appended to that link and verifies no claims: each frame says so
(`backend: "simulator"`, `claimsVerified: false`), so check them by eye. A frame with `relaunchAfter: true` starts the app
again after it. Open on a frame opens its route on the phone, starting the Simulator when it is off.

**A foldable iPhone (the iPhone Duo).** It has two screens, the outer one used folded and the inner one unfolded, and simctl
refuses a screenshot that does not name one ("Cannot choose between 2 displays"). The device layer then reads the screens once
(`simctl io enumerate`), asks Xcode's device tool which one is active (`devicectl device info displays`), and photographs that
one by its id. The screen not in use photographs black (or not at all when it is switched off), so a black or missing picture
is never taken as the app's: the other screen is tried, and with neither lit the frame fails in words. Each manifest entry from
such a phone carries `fold` ("folded" or "unfolded") and `screen` (its id, name and native pixel size). The inner screen's
picture comes out as the person sees it, landscape (2853 by 2007 pixels, 951 by 669 points); the outer one is 1398 by 2034
pixels (466 by 678 points).

Nothing in Xcode folds the phone without a person: simctl, devicectl and XCUITest have no fold, and switching a screen off
(`simctl io screenConfig ... power off`) does not fold it and can leave the phone's home screen crashing until a reboot, so
never use it. The fold is Device Hub's slider, moved by the person.

**Nothing outside the app over a phone frame.** A system surface (the photo picker, a share sheet, a permission alert, iOS's
"Open in" prompt) is drawn over the app and is in no tree the app reads, so a frame's claims can hold while its picture shows
the picker. Each phone picture is read with macOS's text recognition (`tool/device/screen-words.mjs`, built once per Xcode into
the canvas's cache folder) and held against the tree: covered when most of the text the tree draws is missing from the picture,
or when it prints one of iOS's own prompts, its share sheet (Save to Files, or three of its own lines) or the keyboard's
first-use tip. Text under the app's own soft edge (a blur or a fading tint) counts as shown; text under an opaque bar counts
as covered, and the refusal names the bar. A frame whose steps hold a press and leave the app's tree as it was is watched for
six seconds first, since a sheet or picker can come up late; a surface the frame's own press raises is refused once, by name,
with no second try. The capture then stops the app and takes the frame once more from a fresh start, so
the frames after it start from a clean app; covered again, the frame fails by name and keeps its previous picture. The phone
explorer never keeps a press that opens one. A press that changes nothing in the app's tree is watched for up to 4 seconds,
since a picker or a prompt can take seconds to come up. A surface counts as outside the app when the app's text disappears,
when an iOS prompt shows, or when new lines appear that the tree does not hold, such as an alert the platform draws for the
app. On Android it counts when another app's window is in front. The explorer starts the app again, lists the press under
`outside` and names it in its closing lines (snap says them too), so a person knows that control was not followed. Before a run the tools grant the permissions the app declares on the simulator or emulator (`simctl privacy grant`,
`pm grant`; never a real device) and mark iOS's keyboard tips as seen, and say which permissions in one line. Only the first capture on a phone grants; later
runs grant nothing and say nothing. The camera and
tracking have no grant on the simulator. A prompt that still stays after the app is stopped ends the explorer's run, and the
capture's once two frames in a row show it, naming the press; answer it on the phone yourself.

**Starting the app.** A built Expo app (its own `bundleId`, no expo-dev-client) is started by its bundle id, never by a link;
a development build's link is sent only once its scheme is approved inside the phone, so no "Open in" prompt comes up. An app
that starts and never connects is told apart from one with a stale bundle: the line names the port its bundle dials (asked
from Metro) and the port the canvas server runs on, with the fix (reload the app; restart Metro when it does not watch files).

**The Open proof on a phone** takes its picture the capture's way (the frame's settle, two equal shots, the status bar at 9:41)
and keeps each live picture under `rounds/<slug>/open-pass/kept/` to look at a mismatch. It proves that each frame's Open lands
on its screen from the app as the capture leaves it (a fresh navigation stack with the frame's state, data rules and presses),
and proves a frame that misses that way once more from a freshly reloaded app. `devicectl device orientation set` turns the phone with no
permission asked, but the folded phone stays portrait. A frame marked `animated` (on a screen, a state or a map's context screen) is one instant of
something that never settles: its Open on a phone is proved by its claims and its state, and its picture is left out of the
comparison; the check names such frames in its notes.

---

## The comment layer

Drag a rectangle on a frame, type, save. Two artifacts, and the second one is the point, plus any reference pictures the
reviewer added:

- `design-canvas/comments/<slug>.json`: the screen, its route, the pinned state, the region in percentages of the frame
  (so it means the same at any zoom and after a recapture), the note, the hash of the shot it was drawn on.
- `design-canvas/comments/<slug>/<id>.png`: the captured screen with that rectangle outlined on it, with no number (pictures saved before this release keep theirs).
- `design-canvas/comments/<slug>/<id>-a<n>.<ext>`: a picture the reviewer pasted (Cmd+V in the field) or dropped onto the
  box, as a reference, with the round of words it was added with: the note's `attachments`, a `history` round's, or a
  `reply`'s. PNG, JPEG, WebP or GIF, read from the bytes, at most 50 MB, any number per round, kept byte for byte. Each is
  staged first as its own bytes (`application/octet-stream`, into `.pending/`, swept after an hour) and moved in by the save that names it. A comment's deletion, its
  approval at the end of a review, Clear All, or an edit that drops one removes the file. The team page
  (`review-build.mjs`) never carries them.

And `design-canvas/comments/.history`, a git repository of its own holding the record files only. Every write to a review
lands as a commit named for what happened, so `git log -p` is the durable history of a review and the only place a deleted
comment's words survive:

```bash
git -C design-canvas/comments/.history log --oneline -- <slug>.json
git -C design-canvas/comments/.history show <commit>:<slug>.json
```

The comments folder is gitignored, and the send menu (the arrow beside Send to Claude) says so (its Where? hint).

**Why a region and not a selector.** A frame is a picture, so there is nothing to hit-test. What the agent gets is better
for a design note: the screenshot with the outline drawn on it. The PNG is drawn in the browser in a `<canvas>`, which is
why the canvas's own server serves the pictures from the canvas's origin: a cross-origin image would taint it.

**The routes answer only this machine.** The comments and shots routes answer a request whose `Host` is a loopback name or
address (`localhost`, `*.localhost`, `127.x.x.x`, `[::1]`) or the host of `appUrl` in `design-canvas/settings.json`, so a
hostile domain that resolves to this machine (DNS rebinding) reads and writes nothing. A write also needs a browser's
`Origin` to be that host and `Sec-Fetch-Site`, when sent, to say same-origin; its body is JSON and bounded, its picture is at most 8 MB, an attached picture at most 50 MB, sent as its own bytes, and only a PNG, JPEG, WebP or GIF by its bytes, with a plain
file name, its note is
text, and its frame is one the canvas has a picture of. Tools send neither header and talk to the canvas's own server, which listens only on this machine (127.0.0.1 and ::1). A
tool may only mark comments worked or answer one; writing, approving, reopening, editing or judging a comment comes only
from the canvas page, and the route refuses it from anywhere else (403).

**An id names one comment forever.** The file carries `maxId`, the highest number it ever issued; the next id is the
larger of that and the highest live id, plus one (trap 29).

**What else a comment reaches is derived, never stored.** `affected.mjs` compares the commented frame's import walk with
every other frame's, on every canvas, and groups the frames by the files they share: the same page first, then shared
components (five lines; the line under them gives the exact `affected.mjs ... --all` command that lifts the cap), and a file
that draws most of a canvas said once as shell level. A named import is followed through a barrel (`index.ts`) to the file
that defines the name (trap 38), so one hook from a barrel does not tie a frame to everything it
re-exports. The capture's stamp keeps the plain walk, because importing from a barrel runs every module it re-exports. It
works per frame, not per box. `drain.mjs --list` prints these lines under each open note.

**Consumed is a separate axis from resolved.** An agent marks a comment consumed with `drain.mjs` (the route's `PATCH`
with `{ ids, consumed: true, shownOn }`), naming with `--shown-on` the frames whose pictures show each fix. Only a note that
asks something gets an answer: `--question-file` quotes the question word for word from the note or from one of its earlier
rounds (words holding a sentence that ends in "?", more words may follow it, or asking the reader to explain, "explain" alone
or as the last word included), and `--answer-file <path>` (or `-` for stdin) writes the answer onto it, drawn under the note
in the open pin. A question from an earlier round gets its answer under that round (`PATCH { id, answer, round }`), and the
canvas opens that round so the answer is seen. A note that asked something with no answer, in its current words or an earlier round, is refused by
`--shown-on` (and so by `round.mjs --drain`) until it is answered. The answer goes through a file, never inside the command line, where its quotes or `$(` would be run by
the shell. A worked note is the reviewer's to close from then on: its pin offers Approve and Dismiss, and the comments queue
counts it, whether or not its recapture changed the picture. A
PATCH of an id that is not on the canvas is refused with 404, naming the canvas it looked in (trap 20). The layer has no
statuses, severities, accounts or mentions, and adding them is how it becomes heavy.

**Staleness is visible, never silent.** A capture flags every comment whose screen it photographed and whose hash no longer
matches as `stale`; a frame the run kept is never a reason. A reopened note records the hash of the picture it was reopened
on. A verdict recorded from the chat (`verdicts.mjs record`) and any verdict on a section of one option are not counted in Send to Claude: the first is already the agent's, and the second has no buttons. Verdicts go stale too but are never drain work: the drain gate and its advice leave them out, because draining one
deletes it. Staleness is never a reason to drop a comment.

**A review is three places and no more.** Every record is unread in the hand-off, a consumed note in the review row, or
deleted: a note once the review in which the reviewer approved it ends (or on "Clear All"), a consumed verdict by the route, and a verdict whose
option is gone by the next capture, each with its PNG. A note keeps its frame declared until it is approved; the two
exceptions are a panel removed with `explore-map.mjs --remove` or a frame with `--remove-frame`, which takes its notes with it
and lists them, and `explore-map.mjs --retire`, which moves each worked note onto the first of its `--shown-on` frames still
declared. Keep that list exhaustive, or a record becomes invisible work (trap 25).

**Two queues, for two people.** A comment the agent has not ingested is outbound: Send to Claude counts it, and the button is
hidden when nothing is outbound. A comment the agent has ingested is inbound: the fix is on screen and only the reviewer
can say whether it worked.

**What a pin offers depends on its queue:**

- **Waiting** (not ingested): Delete and Edit. A note is edited only before it is handed off.
- **To review** (ingested): "Dismiss", "Approve" and "Approve & Next", and no Edit. Approve closes the box and hides the
  note's pin and outline; the note keeps its number and its place in the walk, and opens from the row grey, with "Undo
  Approve", until the review of the comments ends; the approved notes are then deleted, because a closed comment is one that
  is gone. "Approve & Next" also opens the next comment in the row's order, and after the last one the first that still
  waits; plain "Approve" leaves the view where it is. A note holding the agent's question has no Approve or Dismiss: it
  shows the question, any options, one field, "Delete", "Edit" and "Send" (editing drops the question). A note that asked for
  its own frame to go is closed with the frame and never waits for approval. Dismiss asks for another round on the
  same rectangle: the new words become the note, the answered words move into `history`, and the PNG is redrawn from the
  picture the reviewer is objecting to. It stays one comment on one rectangle. Its earlier rounds sit above the note, each
  folded to its label ("Round 1", "Round 2") until pressed, then showing its words, any answer, and "Fixed, then dismissed"
  or "Answered, then dismissed"; the current words follow under the next round's label.

The popover closes with an X in the corner, Escape, or a click outside it. A comment opens from its pin or from a click inside
its outlined area (the smallest where areas overlap); a press that moves pans, and in Comment mode draws. One box is open at a
time: another pin, area or the row replaces the open one. While a new note, an edit, a Dismiss or an answer is being written,
the row's buttons do nothing, and another comment's pin or area opens it read-only beside the draft, never over it and without
moving the view: its words, earlier rounds, the agent's answer or question and its pictures, with an X and one button, Copy,
which copies its words. A third comment replaces it; Escape closes it first; when the draft is saved or cancelled it stays open
as an ordinary box. A new note's box still empty gives way to an area drawn again; once it holds words or a picture, drawing
elsewhere does nothing.

**One marker style.** A pin and its highlight are red while the note waits for the agent, green (the Comments to Review
color) while it waits for the reviewer, and once approved drawn only while open, grey, with the row grey on it; the number is
the note's place in the row's count, so the pin and the row say the same number; the number is white, the
open pin's too. The open note's highlight fades to 35 percent so what it points at shows through; the eye in its box hides
its highlight, outline and pin until the box closes or the eye is pressed again (its hint reads "Hide highlight", then "Show
highlight"). A note's history never changes its pin.

**The review row belongs to the whole canvas.** The tabs and the devices are views of one canvas, so they carry no dots:
whenever anything waits anywhere on the canvas, the row is at the bottom, on every tab and every device, and its counts cover
them all. It walks one queue, one kind at a time: comments to review, then changed screens (orange edge), then new screens
(blue edge), both read from the `waiting` map the capture writes; inside a kind, tab by tab in the toolbar's order and device
by device, each item once (a screen drawn on two tabs is one
item, shown on the tab in view when that tab draws it, else on the first that does). It starts at the first item on every open and
refresh, from any tab or device, and follows the comment open: one opened from its pin, its area or a link moves the row to it
(grey when approved), and Next and Previous go on from there; a comment back with the agent is not in the row and leaves it
where it is. The row shows only while something in it waits on the reviewer. Stepping switches tab and device as needed and fits the item. The row itself carries no extra
words: when the next item is on another tab or device, the Next arrow's hint says where ("Next: User Flows · Phone"). When
Next leaves a finished kind, its hint names the next kind first ("Next: Changed Screens · Desktop"). The row always shows
Comments, Changed, New in that order, each in its own place; the kind in view is the wide bar. The
capture queues nothing until the reviewer first opens the
canvas: that visit records `viewedAt` in the review file and empties `waiting`, so a canvas is delivered with no marks and
only later arrivals and changes are marked. An automated browser, or a page an agent opens with `?agent=1` added to the
canvas address, never counts as the visit. A small switch beside it leads to each other queue that has something waiting.
Pressed, a switch goes to the first item of its kind. A comment's whole screen is fitted in view with its box under the
outlined area (above it only when the area ends at the bottom of the window); a screen too long for that is shown at reading
size, scrolled so the area and its box are in view; a note worked on other frames (`--shown-on`) opens on the first of them
when its own frame is not drawn. An approved note
keeps its place, number and count, hidden until opened, with "Undo Approve"; a note sent back keeps its place, red, across a reload too, until the
review ends; the last approval or dismissal, or "Approve All", ends the review and the approved ones leave behind a
three-second undo bar. The last button acts on the queue in view: "Mark All Seen" on new and changed screens (and on new and
changed parts) marks them seen at once, and "Approve All" on comments approves them, leaving out a note that holds the agent's
question or offers options not yet picked.

**Red is reserved for annotations.** The comment toggle is not red and is labeled "Comment". The comment box keeps its size
on screen at any zoom: it counter-scales by 1/zoom, and flips to the region's other side when the region sits past the
middle of a frame. It hangs below its region, or above it when below would put it under the review row or the window's
edge, and when neither fits it moves until it lies whole between the top bars and that limit (`placeBox` in
`core/picture-size.ts`).

### Hold to See Before, and a refresh

A changed screen, or one with comments to review, has Hold to See Before in the row under it, right after the
original-version switch (its hint reads "Hold to see it before the last change"): hold it to see the screen as it was before its last change;
let go and the current picture is back. A changed Design System card has the same button under it. The row under a frame
always fits the frame: on a narrow frame Open and the other buttons show as icons. A refresh of the browser tab keeps the
tab, device, zoom and place. While the agent works, the canvas shows a
pulsing dot on Send to Claude and keeps what the reviewer sees as it is; when a round is finished it offers, at the bottom left,
to refresh itself in three seconds (Not Now declines), and the refresh keeps the same place. A page opened or refreshed while a
round is under way, or after one that stopped, shows the canvas as the last passed round left it: pictures, earlier pictures,
the screen list, the review row's marks, worked notes and answers, the Design System and Cleanup tabs. The reviewer's own notes,
edits, approvals and answers, and the agent's questions and status, are as they are now. Hold to See Before shows the picture
from before the last passed round's change. A canvas that never passed (its first build) shows what is on disk. Where the
earlier pictures live, and why a canvas may not offer the action yet: traps.md, 75.

### Answers and questions in a note's box

**Options in an answer.** When the reviewer has to choose, the answer may offer options, as many as it needs (`drain.mjs
--options-file`, one per line; the box scrolls them, its actions pinned); they pick one in the note's box, add a remark, or
write their own answer, and the waiter hands the agent the note, its answer, the picked option's words and theirs. Options that
need pictures are an exploration.

**Brief in the box.** A question, an answer or an option is said as briefly and naturally as to a person beside you; the
reasoning and detail stay in the chat reply. Good: "Put the date beside the title so the picture can sit lower?" Bad: four
paragraphs naming a file and a local address. A question or answer over 400 characters, or an option over 120, is handed back
once unwritten and written as it is only when sent again with `--send-long`; a local address, a path or a file or code name is
never written.

**Ask in a note's box only when the agent would otherwise be guessing.** `drain.mjs --canvas <slug> --ids cN --ask-file <q>
[--options-file <o>] --kind waits --blocks "<what it holds>"` or `--kind with-result`: only about that one note, on a few
notes per Hand Off at most, once per Hand Off of a note; the asked one stays out of `--drain`. It waits first in Comments to
Review, with no Approve or Dismiss; the answer reaches
the agent through the waiter with the note and its question. Every question says its kind, and the agent decides it:

- **waits**: the answer changes this round's result. `blocks` says in one line, in the reviewer's terms, what it holds; a
  waiting question without one is refused. The round stops before anything changes: the question shows on the canvas at
  once, the agent asks the same words and options in the chat with AskUserQuestion in the same turn, starts the waiter again
  and waits. Until the answer comes, through either, the round, the capture, the drain and the pass refuse to go on; asking
  again, a new Send or a restarted waiter release nothing.
- **with-result**: the answer does not change this round's result. The question is kept off the reviewer's page until the
  round passes, then arrives with the result beside the fixed comments; it never holds the round. Its note is left unmarked
  and worked once the answer comes.

An answer the reviewer gave in the chat is recorded with `drain.mjs --ids cN --from-chat "<what they
answered>"` (four words at least, `--pick n` for an option), marked as given in the chat, and the note is then worked as any
answered one. Editing the note instead drops the question. Anything broader goes to the chat.

### Hand Off, the note's box and the request buttons

Send and Copy list the notes in the order the reviewer wrote them, oldest first, each with when it was written and its
position, and record on each note that a Hand Off carried it; a note written or reopened since is the reviewer's until the
next Hand Off, and the waiter leaves it out. After a Send a waiting agent picked up, the menu closes by itself; after a kept
Send it stays open for Copy. Answers in a note's box travel like the request buttons: the press sends which note and which
option, the reviewer's words stay in the note's record, and the waiter prints them as data. Until a waiter has taken it the
reviewer can change it; with no agent waiting the box says so and offers Copy.

**The buttons on an empty view.** An empty tab or device the agent can fill, and the note of a frame with no original, has a
button named by what it asks for ("Build Design System", "Run Cleanup", "Capture Phone Screens", "Capture Screens", "Build
User Flows", "Explore Options", "Build Phone Options", "Add Original"; a device's own name in place of Phone) with "Copy"
beside it. A press sends no words: the canvas checks the request against its fixed list and the declaration and leaves a
marker the waiter takes as it takes a Send, printing fixed wording: what was pressed, on which canvas and device, and which
section of SKILL.md to follow. "Explore Options" means asking the reviewer in chat what to explore before building anything;
"Build Design System" means the scope question first (SKILL.md, "The Design System's scope"). A Send and requests waiting
together arrive as one prompt, the requests first. The Design System's requests belong to the project, so a waiter on any
canvas takes them. The card says "Sent to Claude" while the session that took it runs, says Claude is not waiting (press
Copy) when none is, offers its button again once that session ends with nothing built, and goes by itself once what it
asked for is on the canvas. A request is worked like any spoken ask, then the waiter is started again. With the canvas mod
(SKILL.md, "7. Hand it over") the mod runs the waiter and starts the turn itself, so nothing is started by hand.
