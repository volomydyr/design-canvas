# The traps, with the symptom you will see

They are written symptom first, because that is how you meet them: something looks wrong and the cause is somewhere
else. The first part is what a project can meet. The second part, "Fixed in the tool", keeps the numbers the code cites,
with the cause and the fix in a few lines; a project cannot meet those.

## Contents

1. Styling that does nothing: a canvas drawn by the app instead of its own server
3. A picture that passes every check and is not the design: lazy images
9. Blank captures that are not the pipeline's fault
10. White holes down a long page: scroll-driven reveals
11. A wait that always runs out on long pages
12. A pinned state that shows in one surface and not in another
13. Two frames, one picture
16. Frames that never settle: a JS-driven animation the freeze cannot see
17. Open lands on the wrong state: the pin is client-only and the server is not
19. Claims that fail only in a full run
22. A list that stops at eight rows, but only when a person opens it
24. A frame that proves its claim on the page behind the dialog, or on a skeleton
31. A state no URL reaches, photographed as the page it happens on
35. A clean checkout that cannot resolve `design-canvas/`
38. What a fix reaches, read through a barrel
39. A frame that says Loading and photographs the live list
43. One frame's storage is another frame's start
44. Data that arrives with no skeleton and no claim
46. A frame that waits ten seconds for a request that never ends
48. A menu claim that fails over a dialog and passes everywhere else
50. A file shows as modified, and its diff is empty
53. A push from a terminal is not checked in a project with its own hooks folder
54. An upgrade over an older install leaves lines a commit would carry
58. The explorer says a page never finished loading
63. A canvas that fails its check after the explorer ran
64. A snap that runs a command nobody here wrote: settings.prepare
65. A press that loads nothing, or shows its offline state: a request to another host
66. A press that does nothing on an app that saves over its socket
67. Open lands on the app's failure after a press that saves, or what was pressed on the opened page changed real data
68. A frame the explorer found fails on its next photograph
69. An option that copies a reference's words, data or brand
74. A step on a phone breaks when a row's status changes
75. A changed screen with no Hold to See Before
76. A re-explore marks screens as new or gone though nothing changed
77. Impeccable flags the canvas's own evidence sheets

---

## 1. Styling that does nothing: a canvas drawn by the app instead of its own server

**Symptom.** The canvas looks like a wireframe, or like the app's own styles. Panels are invisible. Raising a color value
changes nothing. Some classes work, which makes it read as a styling problem rather than a build one.

**Cause.** An older install whose canvas pages still run inside the app: their classes came from the app's Tailwind (which
generates only what its `content` globs find) or from a stylesheet the app's own CSS lands on top of.

**Fix.** Run the installer again: it moves the in-app canvas pages and routes out (kept in `design-canvas/rounds/older-install/`)
and the canvas runs from the skill, on its own server (`node <skill>/tool/serve.mjs`), with its own stylesheet and font.
`check-install.mjs` names an in-app canvas page that is still there.

## 3. A picture that passes every check and is not the design

**Symptom.** A gallery page captured at 11kb: correct layout, no photographs. Every claim passed, the capture was stable,
and the picture was worthless.

**Cause.** The photographs are `loading="lazy"`, and a headless page never scrolls.

**Fix**, already in `capture.mjs`: lazy loading is switched off as each image is added, then waited on, and an image on
screen that never arrived fails the capture. An image that finished failing (a dead file) is listed apart; `brokenImages:
true` declares an app that really shows it broken.

## 9. Blank captures that are not the pipeline's fault

**Symptom.** A recapture comes back blank for a whole group of screens.

**Cause.** Someone is editing those files while the dev server recompiles. The route renders fine moments later.

**Rule.** A capture needs a quiet tree. If other work is in flight on the same files, a failed capture is not evidence of a
capture bug; open the route by hand before debugging the pipeline.

## 10. White holes down a long page: scroll-driven reveals

**Symptom.** A whole-page capture has a band of pure white where a real section belongs. Every claim passes; in the browser
the page is fine.

**Cause.** The section fades up on `animation-timeline: view()`. Before its range it holds `opacity: 0`, and a whole-page
shot photographs past the fold without scrolling.

**Confirm it** on the running page before changing anything:

```js
[...document.querySelectorAll("*")]
  .filter((el) => parseFloat(getComputedStyle(el).opacity) < 0.05 && el.getBoundingClientRect().height > 100)
  .map((el) => el.getAnimations().map((a) => [a.animationName, a.timeline?.constructor?.name, String(a.currentTime)]));
```

A `ViewTimeline` with a negative `currentTime` is this trap.

**The fix is in the cascade, and `capture.mjs` ships it.** Re-attaching each animation to `document.timeline` and calling
`finish()` works when you test it and fails at the shutter: the capture resizes the viewport, styles recompute, and the
browser hands the animation back to its ViewTimeline. So the capture stamps every element with a scroll-driven animation
and writes a rule for it:

```js
for (const animation of document.getAnimations()) {
  if (!animation.timeline || animation.timeline instanceof DocumentTimeline) continue;
  const target = animation.effect?.target;
  if (target instanceof Element) target.setAttribute("data-canvas-revealed", "");
}
/* [data-canvas-revealed] { animation: none !important; opacity: 1 !important; } */
```

## 11. A wait that always runs out on long pages

**Symptom.** Every long screen takes the full animation budget and reports one or two animations "paused mid-flight". The
pictures look fine, so the note gets ignored.

**Cause.** Scroll-driven animations run forever, because nothing scrolls. The capture filters them out of the quiet test.

**The lesson.** That note was the finding: the counts landed on exactly the screens with white holes in them (trap 10). A
capture's own notes are findings.

## 12. A pinned state that shows in one surface and not in another

**Symptom.** A state pins correctly in a surface that hosts a preview, and does nothing on the page's own URL.

**Cause.** The state was written where an editor stages changes (a draft) rather than where the page reads them. A preview
host is usually draft-aware; a plain page reads only what is saved.

**Rule.** Pin the state the way the product saves it, and prove it with a selector claim on the surface being captured.

## 13. Two frames, one picture

**Symptom.** A group of screenshots looks the same, and a reader cannot tell why all of them are needed.

**Cause.** Two declared screens resolve to the same address with the same state, so they photograph identically. A reader
hunts for the difference, does not find one, and stops trusting the canvas.

**Rule.** One frame, one picture. A state worth seeing gets its own pin, steps or network rule. Two frames of a journey
with one picture fail the end-of-round check.

## 16. Frames that never settle: a JS-driven animation the freeze cannot see

**Symptom.** `never captured the same picture twice, so it is still moving`, on every screen that holds one particular surface, while
every claim passes.

**Cause.** The freeze pauses CSS animations and waits for `document.getAnimations()` to go quiet. Neither reaches a library
that drives its own ticker and writes inline styles (GSAP, anime.js, a hand-rolled `requestAnimationFrame` loop). A timeline
with `repeat: -1` keeps running through the shutter.

**The fix is in the app, not the tool.** Freeze the animation in its end state while the capture photographs the page,
gated on `canvasCapturing()`, never on the canvas param: Open carries the same address, and the reviewer who presses it
should see the motion run (the hook refuses a local line that reads the param from the address):

```ts
import { canvasCapturing } from "../design-canvas/project/states"; // design-canvas:local

/* Each marked line leaves the commit on its own, so the condition still reads whole without it. */
if (
  prefersReducedMotion
  || canvasCapturing() // design-canvas:local
) {
  /* the completed state: the line fully drawn, the mark at full opacity and scale */
  return;
}
```

Most surfaces already have this branch for `prefers-reduced-motion`; reuse it. Freeze it finished, never dimmed or
disabled: a still frame of a state no user sees is the one thing this tool must not produce.

Motion that ends, driven from JavaScript, can say so instead: while an element carries `data-canvas-busy`, the capture
waits up to 9 seconds before it freezes the page. Remove the attribute when the last beat has landed.

## 17. Open lands on the wrong state: the pin is client-only and the server is not

**Symptom.** Every frame's Open button opens the route's default state instead of the pinned one: a real, plausible, wrong
screen, for as long as hydration takes, which on a cold dev route is seconds.

**Why nothing caught it.** The capture waits for the settled page, so it photographs the right state. The one path nobody
automates is a person pressing Open and looking at once.

**Cause.** Pinned state lives in client stores, so the pin runs in the browser. The server renders the default and sends it.

**Fix, and why it is markup rather than React.** By the time any component can decide anything, the browser has painted the
server's HTML. In `project/canvas-state-pin.tsx`, render an inline `<script>` that, only when the URL carries the pin param,
appends a `<style>` hiding the body, and remove that style in the component's mount effect:

```tsx
const BLANK_UNTIL_PINNED = `(function(){ ... location.search has "canvas" ... document.head.appendChild(style) ... })();`;

export function CanvasStatePin() {
  applyCanvasState();
  useEffect(() => { document.getElementById("canvas-pinning")?.remove(); }, []);
  return <script dangerouslySetInnerHTML={{ __html: BLANK_UNTIL_PINNED }} />;
}
```

Three details that matter: a `<style>` element, never an attribute on `<html>` or `<body>` (that is a hydration
difference); the script clears the style itself on a 5 second timer, so the worst case is never a permanently blank app; and
it does nothing without the pin param. A blank moment is honest; a different real screen is not. A canvas whose Open button
lies is worse than one with no Open button.

## 19. Claims that fail only in a full run

**Symptom.** A full capture reports several screens as missing text those pages plainly contain. The same screens with
`--only` pass.

**Cause.** A pinned state is applied on hydration (trap 17). Under a full run's load on `next dev`, hydration can take longer
than any settle signal, and while the page is hidden for trap 17, its `innerText` is the empty string. Every claim reads as
absent.

**Two fixes that do not work:** re-reading the text for longer (a different set of screens fails), and raising the budget.

**The fix, in the tool.** `CanvasStatePin` sets `data-canvas-pinned` on `<html>` in the same effect that reveals the page,
and the capture waits for it. A timeout there is a claim of its own, naming the pin, so a timing problem never reads as a
content problem. If a project's pin component was hand-written, make sure it sets that attribute, and sets it to
`unknown` when `applyCanvasState()` reports the state as not known: the capture then fails the frame and keeps its picture
instead of photographing the default under the state's name.

## 22. A list that stops at eight rows, but only when a person opens it

**Symptom.** Open on a frame over a list shows eight rows out of three hundred, with the footer still reading the real
total. Every capture and check is green.

**Cause.** A cap added so a dialog frame would not be photographed down to its last row, gated on "a canvas pin is on the
URL". Open carries exactly that URL.

**Fix.** Reach for `oneViewport` first; frame height belongs to the capture. When app code must render differently for the
photograph, gate it on `canvasCapturing()` (the starter states file), which reads the mark only the capture's browser sets.
The check's live pass does not set it, so it sees the page as Open does.

## 24. A frame that proves its claim on the page behind the dialog, or on a skeleton

**Symptom.** All green: a dialog frame that shows no dialog, a "Viewed" frame that shows an expired item, a list frame of
shimmering rows.

**Cause.** A claim matched against the whole page is satisfied by text behind a scrim, a filter chip in the list
underneath, or chrome that paints before the data.

**How it works.** Claims are read from the open dialog stack (with floating layers in front of it) when anything is open,
else from the body, and loading placeholders are waited out first. `forbid` reads the whole document; `expectMissing` reads
the frame's own surface. The capture and the check read the same surface.

**When you write a claim,** ask what else on the page could satisfy it. Chrome that paints before data is not evidence of
data.

## 31. A state no URL reaches, photographed as the page it happens on

**Symptom.** A frame labeled "Edit a Task" photographs the page behind the dialog, or needed a review-only `?canvas=` flag in
production code to be reachable at all.

**Fix.** `steps` on the screen (`references/declaration.md`). Claims are read after the steps, from the open dialog stack, so
a dialog that never opened fails its claims. Open replays the presses through the canvas server.

## 35. A clean checkout that cannot resolve `design-canvas/`

**Symptom.** The dev machine is fine. The deploy build, from a clean checkout, fails: `Module not found: Can't resolve
'../../design-canvas/project/states'`.

**Why.** The canvas folder stays on the designer's machine, and a line of app code that imports it reached a commit without
its `design-canvas:local` marker. With the overlay nothing tracked imports the canvas: every marked line stays in the working
copy, so a clean checkout builds.

**Fix.** Mark the line (an added line, ending in `// design-canvas:local`), then fix the commit. The canvas's Claude Code hook
refuses an agent's edit that adds such a line without the marker, the pre-push hook refuses a push that carries one and names
the file and line, and `check-install.mjs` names an unmarked one before it is committed.
A project from an older install whose seams were committed keeps its canvas folder tracked, so its build resolves: never
untrack that folder while committed app code imports it.

## 38. What a fix reaches, read through a barrel

**Symptom.** `drain.mjs --list` names every frame that imports one hook from an `index.ts` as reached by a fix to anything
that barrel re-exports, or a constant or a schema is counted as a component.

**How it reads.** A component is a function declaration, or an exported const whose value is a function, `memo(`,
`forwardRef(`, `lazy(`, an alias of another component or a wrapper call on one (`component-exports.mjs`); a constant, a
schema or a context is not. A named import is followed to the file that defines the name, up to five levels
(`findDefinition` in `imports.mjs`). A namespace import, a dynamic import and a name that cannot be traced take the whole
module, and type-only imports draw nothing (`affected.mjs`). The capture's stamp keeps the plain walk on purpose: importing
one name from a barrel still runs every module it re-exports.

## 39. A frame that says Loading and photographs the live list

**Symptom.** A frame labeled "Tasks Loading" shows the list with its rows, and every claim passes.

**Cause.** `network: [{ hold: "TaskList" }]` named an operation the page never sends: a renamed query, a typo, a read that
now goes out unnamed.

**How it works.** A screen's own rule is a claim. The capture waits for the page to ask and fails the frame with "the
page asked for TaskList and the capture held it"; the preflight's live pass and the check say the same. Fix the name to
what the app sends.

## 43. One frame's storage is another frame's start

**Symptom.** A frame's picture or its live check depends on which frame ran before it or beside it, in an app that keeps
something in the browser: a step that remembers "asked this visit" in sessionStorage, a stored view choice.

**Cause.** A browser context's storage (localStorage, sessionStorage, IndexedDB, cookies) belongs to every page in it, pages
loading side by side included.

**How it works.** The capture, the preflight's live pass and the check's Open pass give every frame a context of its
own, holding the saved session and the dismissal seeds and nothing else, the four parallel live frames included. The one
exception is an option's states switched in place on one held page, which share that page by design. App code needs no
capture-only cleanup of its storage.

## 44. Data that arrives with no skeleton and no claim

**Symptom.** A picture of a list in the state it started in: a total that still reads zero. Stable, every claim met.

**How it works.** After the page loads and after its steps, the capture waits until no fetch or XHR has been in flight
for 400 ms, at most 10 seconds, and notes what was still out. The preflight's live pass and the check wait the same way.
`--no-network-wait` is for an app that polls so often that every frame would pay the cap. If a figure still fills in late,
give the frame a claim on it.

## 46. A frame that waits ten seconds for a request that never ends

**Symptom.** Every frame carries "network was not quiet within 10s".

**How it works.** A request open longer than 6 seconds (a subscription, a stream, a long-poll) stops counting, and one
still open when its page closes is learned for the run and named once. If the note persists, the app's channel opens late
or restarts; `--no-network-wait` switches the wait off.

## 48. A menu claim that fails over a dialog and passes everywhere else

**Symptom.** A frame that opens a menu inside a dialog fails every claim about the menu's items, while the picture shows
them.

**Cause.** Menus, lists and popovers are portaled beside the dialog, not inside it.

**How it works.** One reader, `SURFACE_TEXT` in `steps.mjs`, reads the dialog stack plus the floating layers in front of
it. If a claim about a portaled surface still fails, check whether that surface is really in front of the dialog.

## 50. A file shows as modified, and its diff is empty

**Symptom.** `git status` lists an app file, `git diff` shows nothing, and a pull or a rebase refuses with "Your local
changes would be overwritten" or "You have unstaged changes".

**Why.** Only the file's local lines changed, outside an agent (an editor, by hand), and no agent hook has run since. git's
quick check sees a new size and calls the file changed without reading it through the overlay's filter. An agent's own edit
does not cause it: the hook re-stages the file right after the edit.

**Fix.** `node <skill>/tool/overlay.mjs sync`, which the canvas's Claude Code hook runs before every git command. Nothing is
lost either way: the lines are in the file, and the commit never carries them.

## 53. A push from a terminal is not checked in a project with its own hooks folder

**Symptom.** A project that runs its git hooks from its own folder (`core.hooksPath`, as husky sets it, or a hooks folder that
is a link into the work tree). The agent's push of a commit carrying canvas code is refused; the same push from a terminal
or a git client goes through.

**Why.** The overlay never writes into a folder the project owns, often tracked, so no pre-push hook exists there. The
canvas's Claude Code hook is the only push guard, and it sees only the agent's commands.

**Fix.** Push through the agent, or run `node <skill>/scripts/check-install.mjs` first: it names every canvas line in the
commits not pushed yet. check-install fails when the hook entries that guard the push are missing.

The agent's guard scans every local branch, so one stale branch refuses every push. If every push is refused naming an old
commit, the refusal names the branch or tag that holds it (`git branch --contains <sha>` lists them too): delete or clean it.

## 54. An upgrade over an older install leaves lines a commit would carry

**Symptom.** After installing over an older canvas, check-install names lines in the layout, the next config, tsconfig, an
ignore file, or a line the team had that is now changed.

**Why.** Older installs wrote canvas lines without the marker, or left agents to edit the team's lines by hand.

**What the installer does.** In setup files (ignore and attribute files, JSON, YAML, tool configs) it puts a change back to
the team's lines when everything it adds is canvas text, a comment, a line under a comment that names the canvas, or a
comma change; a seam line of today's shape stays, marked. It undoes Next's re-layout of `tsconfig.json`, takes Playwright
(local canvas) and Tailwind added only for the canvas out of package.json, puts the lockfile back when package.json is the
team's again (Playwright loads from the skill), removes a new file that holds only canvas lines, moves the copies an older
install put in the project out (the tools, the core beyond the three files the app compiles, the canvas pages and routes in
the app, with their own stylesheet), and marks a comment of several lines whole. Each file as it was is in
`design-canvas/rounds/older-install/`. App code is never rewritten.

**Fix.** Anything it could not do safely is listed under "Not done" with its fix, and the install exits 1: fix each line and
run it again.

## 58. The explorer says a page never finished loading

**Symptom.** `FAIL /tasks/7 0 state(s), 0 press(es): it never finished loading in 60s (it says "Loading...")`, or "(it
shows no words)". The page gets no states, and the capture of a frame there may wait out its whole budget too.

**Why.** The explorer reads and presses nothing on a page still loading: a skeleton read as the page would be its only state,
and two records of one page, both still on their skeleton, would read as one page. A page counts as loaded when it shows words
other than a line that only says it is loading. Placeholders (a skeleton, `aria-busy`, a pulse, a progress bar, 24px or more
on one side) get the capture's budget; one that outlasts it is said once ("explored as it shows") and is no failure. A dev
server compiling a page on its first visit, with data that streams in seconds later, can take longer than the wait.

**Fix.** Give a slow server more time (`--load-seconds 90`), or name what loaded means with `--ready '<target>'` (a selector
as `css=...`, or a control's name), which then decides instead of the loading words. A page that keeps a loading line on
screen for good (an empty panel that says "Loading..." forever) is a bug in the page.

## 63. A canvas that fails its check after the explorer ran

**Symptom.** The check fails with `the last snap run of tasks (...) ended NOT READY (...)`, `the last snap run of tasks
(...) never finished`, or `3 of the 40 frame(s) the explorer reached are not declared on tasks`; or an edit to a canvas file
is refused with `this edit takes the explorer's frames out of design-canvas/project/canvases/tasks.ts`.

**Why.** A canvas the explorer built is ready only from a snap run that ended READY FOR REVIEW, and every frame the explorer
reached stays declared: hand-written frames go after `...explored.flows` in the canvas file, never instead of it.
Exploration canvases, the Design System and canvases the explorer never ran on are held to neither rule.

**Fix.** Fix what blocked the explorer (a first-visit popup, welcome dialog or promo goes into `design-canvas/dismiss.json`;
the run's own lines name the rest) and run `snap.mjs` again until it ends READY FOR REVIEW. A state to leave out is the
explorer's `--skip`, never a frame taken out by hand.

## 64. A snap that runs a command nobody here wrote: settings.prepare

**Symptom.** A snap of a plain web project runs something you did not type: a download, a script, a build you do not
recognize. Nothing asks first.

**Why.** `prepare` in `design-canvas/settings.json` is run through a shell on every snap, before the pages are served, so it
has the same trust as `buildCommand` and `serveCommand`: whatever the file says runs as you. The installer writes it itself
(`python3 build.py`, `sh build.sh`), and in a shared canvas `settings.json` is a committed file, so a teammate's commit or a
cloned repository can change the command.

**Fix.** Read `prepare`, `buildCommand` and `serveCommand` in `settings.json` after every pull and before the first snap of a
cloned project, as you would read a script in its `package.json`. A command you do not recognize is taken out or replaced with
the project's own build before anything runs.

## 65. A press that loads nothing, or shows its offline state: a request to another host

**Symptom.** A frame shows the app's own failure (a save that failed, a live feed that never connects, a retry button) where a
person's browser works, and the run prints `refused a request to another host (POST api.example.com/...)`.

**Why.** Reads from other hosts pass: in the browser runs (explore, capture, the check, the Design System) and on Open in a
person's own browser, a GET, HEAD or OPTIONS fetch or XHR and an event stream reach outside services (a chart's data, an
exchange rate), so the frames show the content a person sees, as it is at that moment. Anything else sent to a host that is
not the app's (`appUrl`), another app in `apps` or this machine (a POST or other write, a beacon, a socket) is answered by the
canvas and never sent, whatever the canvas says about writes (a canvas with `{ writes: "allow" }` too), so a capture never
writes to a third party. Pictures, fonts, scripts and styles from a CDN load as always. On Open the page's console names each
refused host once.

Not covered: phone runs (iPhone, Android, Flutter). On a phone the app has no address of its own the canvas could tell apart
from a third party's, so nothing is refused there: the app reads whatever its backend and its SDKs send, and only a frame's own
network rules answer in its place.

**Fix.** For a frame that must show fixed data instead of today's, answer it in the frame:
`network: [{ answer: "/v1/currencies/usd.json", data: {...} }]`. For an app whose own backend lives on another host (a staging
API, a hosted database, a GraphQL endpoint read by POST, a live socket), list that host in `design-canvas/settings.json`:
`"allowReads": ["api.staging.example.com"]`. Writes to it stay blocked either way.

## 66. A press that does nothing on an app that saves over its socket

**Symptom.** In explore or a capture, a press on a LiveView, Blazor, Socket.IO, Meteor or Action Cable page, or a GraphQL
mutation sent over a socket, shows a spinner or the app's own error and nothing changes; the run ends with
`write(s) blocked: event delete_trip (socket localhost:4000/live/websocket) x1`.

**Why.** While writes are refused, a socket to the app's own host in one of those protocols is sent on to the app, and each
message that reads as a save is held there and counted with the other writes: a GraphQL mutation (or an operation whose type
cannot be read), a Phoenix or LiveView event that is not a join, a leave, a heartbeat or a link, a Socket.IO emit, a Blazor
browser event or call from script, a Meteor method call, an Action Cable `perform`. Those protocols send every press to the
server, so on such a page most presses are held, as every non-read HTTP request is. GraphQL and Phoenix get their error reply.

Not covered: a socket in any other protocol to the app's own host (a hand-written one, SignalR outside Blazor, STOMP, MQTT) is
not read, so a save sent on it reaches the app. Explore such an app only against a test or local backend.

**Fix.** A frame that needs the state after a save gets it from a pinned state. For captures of an app on a local backend,
declare `{ writes: "allow" }` (its sockets then pass too), or list a part of the socket's address in `allowWrites`; the
explorer holds saves whatever the canvas declares.

## 67. Open lands on the app's failure after a press that saves, or what was pressed on the opened page changed real data

**Symptom.** A frame reached by a press that saves (Save, Delete, an upload) opens on the app's own failure or retry state, and
the page's console says `held a save while the frame replayed (POST ...)`. Or, the other way round: something pressed on a
page Open had landed on created, changed or deleted a record on the saved login's account.

**Why.** Open replays the frame's presses in the reviewer's own browser, and while they replay every save the capture's guard
aborts is held there too (the same verdicts, `writeVerdict` and `socketWriteVerdict` in network.mjs): a fetch, an XHR, a beacon,
a form post or a socket message that saves never reaches the app, and the canvas server answers a save the page cannot see
itself (a worker's, a frame's) while the replay's mark is set. The page meets the failure the capture's page met, so a frame
the explorer kept lands where its picture was taken. Once the presses are done the replay hands the page over: the page says
"This is the live app now: what you press here is real" for a few seconds, nothing is held any more, and every press from
then on reaches the app signed in as the saved login, as on the app itself. This holds on every canvas: one that declares
`{ writes: "allow" }` (a throwaway sandbox) lets its capture save, but its Open still saves nothing while the presses replay,
so a frame reached after a save there may land on the app's failure state.

The opened page runs on the canvas server's own address, not the app's, so neither the replay nor anything pressed after it
reads or changes the localStorage or IndexedDB the app keeps on its own address: an "erase everything" frame of a one-page
app erases only the copy on the canvas's address. Each fresh Open sets that copy back to the capture's state: localStorage to
the capture's storage, and IndexedDB emptied (the canvas's own keys and databases stay), so every Open lands like its
picture and nothing typed after an earlier Open carries over. Cookies are different: a browser keeps them per host name, not
per port, so when the canvas and the app share a host name (both on `localhost`), the saved login's cookies an Open sets, and
any cookie the app sets on that page, are the app's cookies too. The person's own session there is then the saved login's.

On a phone or tablet the presses run with the app's own save guard on, as in the capture; where the app's saves cannot be
stopped on the device (`backendSafe` not set, a stack the in-app part cannot see), Open shows the frame's page without its
presses and says why. Once the presses are done the canvas releases the guard, named for that Open's press (React Native's
probe `release`, Flutter's `ext.designCanvas.release`, a Darwin notification inside the iOS Simulator, the Android
provider's `release`): the frame's data rules stay, and the app saves for the person, as the web page does after its
hand-over. An app whose canvas part is older than the tools cannot take the release: the Open page says the app still
holds its saves, and starting the app again gives it back.

**Fix.** Nothing to fix for the first symptom: it is the capture's own state, and the picture shows what the frame claims.
A frame that must show the state after a successful save gets it from a pinned state or a frame's `answer` rule. For the
second, press only what is meant to change the saved login's data on a page Open landed on.

## 68. A frame the explorer found fails on its next photograph

**Symptom.** A frame the explorer wrote passes once and then fails with `no visible button named "745 credits"` or
`2 visible elements match css=[role="dialog"] > ...`.

**Why.** Its step named the control by words that change between loads, or by its position inside a dialog. The explorer now
names such a control by its test id, by its words without the number (`css=button:has-text("credits")`), or by its name
inside the dialog (`within`, `nth`), and checks that the step finds that one control when it records it. Pages explored
before keep their recorded steps until the page's code changes.

**Fix.** Run snap again on that page with `--all` (or change the page), or give the control a `data-testid`.

## 69. An option that copies a reference's words, data or brand

**Symptom.** An option reads like the product it was referenced from: that product's texts, sample data, logo or exact
colors, not the product's own.

**Why.** A reference lends layout, structure and feel; the product's content, texts and data stay. A new look may take a
reference's color world and mood, adapted, never a brand's palette, logo or texts. Recreating a reference literally needs
the reviewer's own request (`literal: true` on the question).

**Fix.** Rebuild the option with the product's own words, data and parts, keeping what its plan's `references` say is taken
from each; set `literal: true` only when the reviewer asked for the reference as it is.

## 74. A step on a phone breaks when a row's status changes

**Symptom.** A phone frame the device explorer wrote passes once, then its step finds no control named
`"Device Not Connected"` once the row reads "Device Connected", or a name with a count in it.

**Why.** Its name was recorded whole, status or number included. The device explorer now records such a control by a steady
test id, else `text=Device` (the row's steady title: the control whose name holds those words, whole and in order), else the
same with `nth`, and checks each step finds that one control when it records it. Steps recorded before keep working.

**Fix.** Explore the page again, or give the row a test id.

## 75. A changed screen with no Hold to See Before

**Symptom.** A screen marked changed, or one with a comment to review, has no Hold to See Before in the row under it.

**Why.** The action is offered only where an earlier picture exists. The earlier pictures live in
`design-canvas/shots/<slug>/previous/` and, for Design System cards, `design-canvas/shots/_system-previous/`; they travel with
the pictures, and a canvas whose pictures predate them offers the action only after its next change. A frame showing its
original screen never offers it.

**Fix.** Nothing to fix: the next capture that changes the screen keeps its earlier picture, and the action appears.

## 76. A re-explore marks screens as new or gone though nothing changed

**Symptom.** A snap of an app whose code did not change brings new screens, marks others gone, or gives a screen other
steps, most often among look-alike records (one row's sheet in place of another's).

**Why.** The explorer's tabs once raced, and whichever came back first decided which record's sheet was kept. The explorer
now decides each press in the app's own order, and writes the pages of a several-page site in their listed order, so two
explorations of an unchanged app are identical. A canvas explored before keeps every id; its next exploration adds a few
states and may change some steps once, and after that it is stable.

**Fix.** Nothing for the explorer itself. The explorer reaches such a state once more and watches it until it holds still; a
press the browser does not make is tried again before its turn, the last time with longer waits; every press still not made
is named in the closing note with its state and why. When the run's note names states that did not show again from a fresh
load, their content changes per visit: plant the data in settings `storage`, or fix the clock (`clock`).

## 77. Impeccable flags the canvas's own evidence sheets

**Symptom.** An Impeccable audit or critique of the project lists findings on pages under
`design-canvas/evidence/<slug>/sheets/`, and the install check then names lines in the project's `.impeccable/config.json`
that point into the canvas folder.

**Why.** Those pages are the canvas's own evidence sheets (references and comparisons the exploration writes), not the
product. Impeccable reads them because they are HTML in the project.

**Fix.** Skip Impeccable's findings on `design-canvas/evidence/<slug>/sheets/`: they are never the product's to fix. Never
write an ignore entry for them into a project's config (`.impeccable/config.json` or any other tracked file).

---

# Fixed in the tool

Kept so the numbers the code cites still resolve. Each one is in the code already; a project cannot meet it.

**2. Captions vanish; the comment box is cropped at the frame edge.** `content-visibility: auto` implies paint containment,
which clips what a child paints outside the box. The annotation layer is a sibling of the picture box.

**4. Zoom, wheel and keys dead while dragging works.** A `requestAnimationFrame` handle canceled but not nulled in cleanup
died in React's development double-mount. Handles are nulled in cleanup.

**5. Panning gets slower the more canvas exists.** `will-change: transform` on a world wider than the GPU's largest texture.
The world carries no `will-change`.

**6. Frame drops on a plain drag or zoom.** A CSS variable rewritten on the world every frame invalidated every descendant.
Variables are written only when they change, and during a zoom only on the elements that read them.

**7. A finished page that waits 45 seconds.** The load predicate waited on cross-origin frames and on images outside the
shot. Unreadable frames are skipped and only images in the shot are waited for.

**14. Icons 4px wide.** The core's `cn` is a plain joiner, so a `px-0` meant to override a shared padding lost. Nothing in
the core writes a utility expecting to override another, and icons carry width and height attributes.

**15. Inherited from live frames.** Nested frames are frozen too; "settled" means rendered text, not child elements; frame
edges are shadows, not borders, so scaling leaves no seam; caption space is declared once in `graph-layout.ts`.

**18. A new control on a frame that hovers and never fires.** The pan surface captures the pointer on `pointerdown`, so a
press that starts on a control ends on the surface and no `click` fires. Controls carry `data-canvas-chrome` or stop
propagation on `pointerdown`. Prove a new control with a real `page.mouse.down()` and `up()`, never `locator.click()`.

**20. A 200 that patched nothing.** A drain sent the slug in the body while the route reads it from the query. A PATCH of
an id the canvas does not hold is a 404 naming the canvas, all or nothing.

**21. The recapture loop.** Hashing only the files a screen names misses a change to a shared component. The stamp walks
imports, includes the pinned state's file, and a failed frame gets a second pass alone
after the lanes drain.

**23. A desktop frame laid out at a phone's width.** A screen with no viewport of its own inherited the previous screen's.
Every screen sets its viewport, and a guard throws when the layout width and the picture width disagree.

**25. Clear All offers to delete thirteen comments on a canvas whose hand-off says one.** Records sat outside every count.
Every record is in exactly one of three places: unread in the hand-off, a consumed note in the review row, or deleted
(a consumed verdict, or an answered comment whose screen left). The sweep runs on every capture exit.

**27. A green tail above a failure list.** The check's last line is its verdict, `PASS` or `FAIL (<count>): …`, on every
exit. Read the last line.

**28. A sign-in page on every frame, and a crash that printed the tokens.** The first page is checked for a sign-in redirect
before any lane starts, and launch errors print only their first line with the session scrubbed (`browser-guards.mjs`).

**29. A comment number that means two comments.** An id of the highest in the file plus one is reused after a delete. The
file carries `maxId`, which only goes up.

**30. Comments pinned to frames a promotion removed.** `successors` names where a removed frame's comments go, and a frame
gone with a live note and no successor refuses the run.

**32. A refusal found ten minutes into a run.** `preflight.mjs` runs the checks that are decidable from the file first, in
seconds, with the same code the check uses.

**33. A frame changed and nobody said so.** Every capture compares each re-photographed frame with the picture it replaced
and flags change outside the commented regions.

**34. Tools told different ports.** `design-canvas/settings.json` holds the address once, there is no default port, and
`round.mjs` proves the server knows this declaration.

**36. A live pass that compiled every route.** The check's Open pass visits only frames never proved or whose route, steps
or data rules changed since their Open was last proved; `--live-all` is for proving a whole canvas.

**37. Browsers nobody closed.** Every tool launches through `browser-lifecycle.mjs`: a `finally`, signal handlers that kill
the process group, and a detached watchdog for a SIGKILL. A new tool uses `launchBrowser` or `withBrowser`.

**40. A held request that reached the server when its page closed.** A browser releases what it holds when a page closes.
Held routes are aborted in the `finally` that closes the page.

**41. A picture of a page that did not arrive.** `shot-guard.mjs` refuses a new picture far smaller than the one it replaces
from a page with almost no text, and keeps the old one.

**42. Six stale steps, eight minutes.** A step that cannot be done is final: listed apart and never retried.

**45. A white band under every dialog, in installed Chrome only.** Installed Chrome dropped the viewport emulation for the
screenshot session. The shutter's session sets the metrics itself, and a guard throws if the height moved.

**47. Good frames refused over one dead file.** An image that finished failing must not be treated as still arriving. It is
photographed, listed apart and never retried (`images.broken`).

**49. Every frame waits the same 1.6 seconds.** Waits are signals, not fixed times: images are made eager as they are added,
and the floor is a settle (400 ms with no change, capped at 1.2 seconds). Every animation is finished before each proof shot, so a late surface is
drawn finished.

**51. A marked line from a teammate's commit, dropped by the next commit here.** A filter that takes every marked line out drops a
`design-canvas:local` line that arrived through a pull with the next local commit of that file. A marked line or block the
committed version already holds is tracked text: kept, seen by git, and removed here when it is removed
upstream. Only lines local to this working copy are overlay lines. An identical copy of a committed marked line counts as
committed too, and the pre-push scan names it in one line without blocking, because every remote-tracking ref already holds
it (a merge's first parent alone does not, so it is not the test). A hand-off line is collected and shown only when it is proven to be this
copy's own: absent from HEAD and from a merge or rebase in progress, and never added at that path by any commit a ref reaches.

**55. The overlay's edge cases.** A path with glob characters (`app/[id]/page.tsx`) is escaped in `info/attributes`, so the
filter applies. A begin with no end hands git the whole file, so the commit is stopped on every path. Hand-off lines are saved
before any file is rewritten, so a collection stopped half way loses none, and a dry run or a push that sends nothing takes
none. A line kept aside keeps its neighbors and stays kept aside until it is back; a stash popped puts it back by itself, and
`overlay.mjs forget <file>` drops it. Where git hooks cannot be written, any agent command that runs git and mentions push (any
spelling or form) is scanned across every commit no remote holds: every local branch, tag, the checked-out commit and any commit
the command names. It is refused when the scan finds canvas lines anywhere, so one local branch carrying them refuses every such
command until it is fixed, pushed clean or deleted; a scan that cannot run refuses too. The push scan reads every
pushed commit in one git process, unquotes paths git quotes,
ignores diff prefix settings, judges a line against the branch being updated (a leaked branch elsewhere on the remote
whitelists nothing), and covers every commit no remote holds when the remote's commit is unknown (a force push over unfetched
commits). A project hook written for sh or bash still runs with its own path as `$0`. Every path reads a line through one
classifier, so a marker written slightly wrong (words after it, inside a string) is ordinary text that git keeps and the push
scan refuses. An ignore or attributes file and prose (`.md`, `.txt`) may name a canvas path, and so may a file a
tool writes for itself (a cache, a lockfile, a snapshot, a source map, build info, a log): the scan reads it as data, not
canvas code. A marker in it is still refused.

**56. A base that blamed the designer for the developers' removals.** A base that follows a pull only when the agent runs
it misses the rest. It follows the developers' commits however they arrived: after any git command and before a canvas command that runs the
parity check, a base moves when commits a fetch brought, and the base lacks, changed its files. A name that is not plain (letters,
digits, dash, underscore) never reaches a command the hook prints. A removal entry, or simple mode over real logic, counts only
when `parity.mjs` recorded it (`--remove`, `--mode simple`): each carries a digest keyed by a secret
kept outside the repository, so the check refuses a hand-written or changed one, by any route. The hook refuses such an edit or
shell command early, as a warning; the check is the control. Against the local agent, which runs as the same user and can read
that secret, this is a guard against drift, not a boundary: the report names every entry it did not record. Against outside
input (an entry in someone else's commit) it holds: such an entry is refused and its text shown quoted on one line.

**57. A pulled declaration that ran on a git command.** Loading the declaration runs `project/flows.ts` and whatever it
imports, so a hook that loaded it before every git command would run someone else's commit on the next `git status`. A
canvas command writes the
option files to `design-canvas/rounds/option-files.json` when it loads the declaration (`declarations.mjs`), and the hook
only reads that file as data. Until the next canvas command, the push also refuses a new file in an `explorations/` folder
beside a declared screen. Against outside input (a commit pulled from a teammate) it holds: no hook event loads the
declaration. The canvas commands still run it, as the person running them chose to.

**52. Open on a frame not captured yet lands on the default state.** The Open link takes the pinned address from the capture
manifest; without one it falls back to the address the capture would use (`openAddress` in
`types.ts`), which carries the pinned state.

**59. A name and its import changed in two edits are refused twice.** The option check reads the whole file each edit
leaves, and the option pages import it as soon as it is saved. A change to an option that touches a name and its import is
one edit (one Edit spanning both lines, a MultiEdit, or a Write of the whole file).

**60. A slot line that lost its space.** The edit tool trims trailing whitespace from the new text, so an Edit whose new
text ends in a space drops it (`"tasks/edit-step"props=`). Never end an Edit's old or new text on a space: end both
on the next real character (`props=`).

**61. The hook is the first guard of the comments, the file itself is the last.** The hook refuses an edit of
`design-canvas/comments/` and a call to the comments server, which signs what it writes; read comments with
`drain.mjs --canvas <slug> --list`. A shell write is caught where the file lives: the next read of a file the canvas did not
write last (edited, its signature removed, an earlier signed version copied back, or deleted while its history holds
comments or a queue) puts back the last version the canvas wrote and says so; `drain.mjs --restore-signed` does the same on
demand. It cannot catch the history itself being rewritten, and a project with no history refuses an edit or a removed
signature instead of restoring.

**62. Design System cards that looked nothing like the parts.** The canvas once drew each part with props it invented: its
own name as its content, no width, no real children. A dialog became a blank strip as wide as the window, a field a lone
chevron, and the card no longer matched its examples. A part is now drawn with what the screens really handed it (recorded
on every capture), at the width they drew it. A part whose content is whatever its caller passes in (a dialog, a sheet, a
card, a menu) cannot be rebuilt from props at all, so each of its variants is the picture cut exactly to its box from a real
screen, in its Default state only. Crops of a whole screen on gray tiles do not show a part on its own, so a design system
reads as one sheet per part, its states across the top and its variants down the side.

**70. Every state of an option photographed as its first.** The capture loads an option page once and moves its address to
each next state. A router that follows only popstate (React Router, a Next App Router before 14.1) never heard the move, so
the capture waited 15 seconds and photographed the state before. It now fires popstate after the move, and a page that has
not drawn the new state within 2 seconds is opened fresh at its address.

**71. A code change in a Vite project that reached no screen.** Vite's template keeps the `@/` alias in tsconfig.app.json,
which the root tsconfig.json only lists under `references`. The import walk read the root file alone, resolved `@/` to the
project root and found nothing. It now follows `references` to the first file that declares `paths`.

**72. The product's own translated words listed as new copy.** The option check read the product's words from its code and
skipped `public/`, where an i18next app keeps its locale files. It now reads the JSON under `public/` (never the scripts
there) and the locale files settings.json names.

**73. Every option refused in a plain JavaScript project.** The option check reads `.tsx` options with TypeScript and took it
only from the project. It now takes the project's, else one in the canvas folder, the skill (whose own packages include
TypeScript) or on this machine (a global install, npx's cache), and names what to install when there is none.
