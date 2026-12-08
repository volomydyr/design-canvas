# Writing the declaration

`design-canvas/project/flows.ts` and the canvas files it imports (`project/canvases/<slug>.ts`) are the only place screens
are named. They are plain data an agent can produce by reading a repo's routes, and they are the whole of what has to change
when the app does. `snap.mjs` writes a canvas's file once, reading the explorer's output (`generated/<slug>.json`): frames
written by hand go after `...explored.flows`, never instead of it, and the check fails such a canvas when a frame the
explorer reached is missing or its last snap run did not end ready (`generated/<slug>.snap.json`). A hand-written frame
that shows the same state as an explored one (same address, same number of presses) may stand for it with
`explored: "<explored id>"`. Adding a screen is one
entry plus the edge that says how a person reaches it. `core/types.ts` documents every field;
this file gives the rules and their reasons.

## One screen

```ts
{
  id: "empty-projects",         // stable. Renaming it orphans that screen's comments (see successors)
  label: "Nothing saved yet",   // brief, and about the same length on every frame
  note: "What it is for",       // not what it looks like: the frame shows that
  route: "/projects",           // a real route, with any query the app already understands
  state: "nothing-saved",       // optional; names an entry in ./states.ts
  kind: "Empty states",         // its section in Grouped Screens. At least two screens per kind
  source: ["app/projects/page.tsx", "components/projects/project-list.tsx"],
  expect: ["Nothing here yet", "Create a project"],
  expectMissing: "Recent projects",    // the only proof an empty state has, see below
  expectSelector: '[data-testid="cover"][data-filled="true"]',
}
```

**`expect` proves that the frame shows what its label claims.** It is text that must be present in the settled page:
one string, or a list of which all must be there. Two labels that resolve to the same state is the failure it catches,
and it is the failure that really happens: two frames with different labels that both render the same screen look
complete and are wrong.

**While a dialog, sheet or viewer is open, only it is the page.** Its text counts, and so does a toast or live region the
app shows on top of it (status, alert, aria-live, sonner, react-toastify); a toast the dialog covers, the page behind the
dialog and screen-reader-only announcements do not.

**Choose the claim from the page, never from the label.** Pages title-case, truncate and abbreviate; a search page
prints the query title-cased, and a detail page may never print an item's internal code. A claim written from the label
is a claim about what you assumed.

**A string the app fills in at run time is claimed as the page prints it**, never with its placeholder: the locale's
`Type {confirmation} to confirm` is claimed as `Type RESET to confirm`, and the preflight matches it against the template.
When the filled-in part is set in its own element, the page's text may not hold the sentence in one piece; then claim the
fixed words on each side as separate strings.

Claims are read from the frame's own surface: the open dialog stack, with menus and popovers in front of it, or the body
when nothing is open (`SURFACE_TEXT` in `steps.mjs`), in the page and in every same-origin frame inside it. So a dialog
frame is proved only by what is in front of the scrim.

**A claim counts only where it is seen.** Words and an `expectSelector` must be on top where they sit: words in the page
that a panel at a higher layer covers are there and unseen, and fail ("on the page, but under another surface"). The test
is a hit test at the middle of each box the words or the element fill. A layer hides what is under it at half strength or
more: its alpha (in any color form, `rgba`, or `oklab`, `oklch` and `color()` with a slash, as Tailwind writes
`bg-black/50`), times its opacity, or a gradient by the mean alpha of its colors; a layer that blurs what is behind it
(`backdrop-filter`) hides it however light. Below half strength it lets the page through: an empty clear wrapper, a closed
overlay at alpha 0, a loading shimmer over a field. A loading placeholder inside the element's own small box is the
element's own state, and a canvas or a picture that ignores the pointer is decoration; any other layer covers, the pointer
or not. Words beside or below the window count as seen.

**Full length or one screen.** A frame's picture is its full length when it asks (`fullPage`), no dialog, sheet or menu is
open, the page is taller than its window by a tenth, and it has content below one screen (any visible element more than 8 px past the window's bottom) (`wholePageOf` in steps.mjs, the
one rule the capture photographs by and the preflight and the check read claims by). On a full-length picture, laid out at
its full height, a bar along the window's bottom (a phone's action bar: fixed itself, a strip at the end of a fixed clear
wrapper, or sticky at the end of a scroller, always in the window's lower half) and the cut of a scroller that ends above a
static action bar hide nothing. On a first-screen picture what they hide is "below the first screen of a first-screen
picture", however far below: claim words above the bar, or, on a page long enough to be photographed whole, make the frame
`fullPage`. Every miss names what is on top: its tag, test id or classes, position, and where it is. Words inside an iframe
are tested against the iframe's own layers only, never against a layer of the page over the iframe. On a phone the picture is
the first screen: an edge whose origin sits below it keeps its arrow, drawn from the frame, and a press on a control below it
is scrolled into view first, so the picture shows what the press changed.

The capture, the preflight's live pass, the check's Open visit and a fleeting frame's hold all read claims this one way
(`readClaims`), and the preflight and the check wait for them as the capture does (`waitForClaims`: every claim seen, every
one of the frame's own rules asked for, on the capture's budget), with the pointer moved off the page after the steps
unless the last step is a hover.

**`expectMissing` is how an empty state proves itself, and it is not optional there.** Every positive string on an
empty list page is equally true of the same page full (the page title is on both), so `expect` cannot separate them.
What separates them is what the page does not say: no filter strip, no recent band, no results row. The preflight refuses
a frame whose own network rule answers with an empty list (`[]`, or an object holding only empty lists and counts) and that
declares no `expectMissing`, unless another rule of the frame answers the page's other content.
The explorer's Empty frames are held to it too and write it themselves: up to two lines the page at rest showed and the
emptied page does not, steady copy (a header, a filter strip) before a row's text, never a date, a time or a count. An
Empty state with no such line is not drawn.

**`expectSelector`** is the same claim for a state with no words in it: an uploaded image is a picture, and which step a
dialog is on is an attribute.

**`focus: "<selector>"`** is for the one frame in a flow where someone is typing. The capture blurs every document before
the shutter, so a field mid-use would photograph as the resting design. Declaring the field puts its focus back after the
freeze, caret at the end of the value, and asserts it. Do not use it anywhere else: an unasked-for focus ring is what the
blur exists to prevent. A frame whose claims the blur takes (a list open only while its field holds the focus) needs no
`focus:`: the capture retakes it once alone with the focus kept.

**`source`** is one or two files: the route file, then the component that owns the surface. A picture cannot answer
"where does this live", so an agent asked to change a frame starts here. Keep it short; the preflight fails
a path that does not exist, and the capture follows its imports to decide which frames to photograph again. A frame of a
dialog, sheet or menu lists that surface's own file: the preflight's note "Reachable but not on the canvas" names every
such surface, and every address linked or navigated to, that the declared screens' files reach and no frame shows.

**No two screens may resolve to the same address and state.** They photograph identically, a reader looks for the
difference, does not find it, and stops trusting the canvas. A state worth seeing gets its own pinned state, steps or
network rules; if it cannot have one, it does not need a frame. Steps and network rules count as part of the address.

**Write labels and notes in the product's words, never the tool's.** They are read by a designer. Before writing a
label, check the word appears in the product itself.

**A group of one is not a group.** A `kind` holds at least two screens; do not sweep leftovers into an "Other" bucket
either. The groups run in the order of the canvas's `kinds` list, the same on every device (a kind the list leaves out comes
after them, as first met), and a kind named `<Page>: <part>` sits directly after `<Page>`, after that page's earlier parts.
**`soloKind: true`** is for the subject that has no other section: a section
of one is then honest, and padding it with a near-duplicate would be worse.

**A section is one surface and its states.** One page, sheet, dialog or menu per section, named by its own title. A screen
goes under the topmost surface it shows (the open sheet or dialog, by its own header), never under the page a press started
from. A surface shown once is no section: it sits in the section of what it opened over, named by its own title ("Password"
in "Settings"). Order: the page's own states first, then the surfaces it opens, top to bottom; inside a section the surface at
rest first, then its variations, then messages and errors last.

**A section splits by state family, never by count.** Past 12 screens it stops being comparable at a glance: move its
messages (confirmations, toasts, banners after an action) to `<Section>: messages` and its errors to `<Section>: errors`. Never
"1 of 2", never a part of one screen. A section of one family that is still over 12 stays whole: nothing splits it by
meaning. The canvas check refuses a section over 12 only when such a split is possible, and the explorer splits its own the
same way.

**Frame names say the state, never the section's name again.** In a designer's words, under five words: Default, Empty,
Loading, Filled, Editing, Selected, Error, Disabled, Success. Add what caused it only when two frames of a section would
otherwise read the same ("Filled, $12", "Error: amount missing"); a message keeps the product's own words ("Backup copied");
an edge case is named as one ("Long name", "100+ entries", "Over the limit").

**One feature with other data is shown once.** Screens that are one template filled with other data (a recap per month, a
detail page per item, a sheet per row) are one section showing one instance. Another instance stays only for a state the
first one does not show: nothing in it, the longest, an error, a different layout, named by that state. Decide it by
structure (one title pattern with other data words, the same layout), never by the words themselves.

**One canvas per destination.** An app with a main navigation (tab bar, sidebar, top menu) gets one canvas per destination,
in the navigation's order, after a "First run" canvas when it has onboarding or an empty start (the restart with example data
after an erase belongs there), then settings and the rest. Where a journey goes on in another canvas, it ends on a boundary
card (`explainKind: "canvas:<slug>"`, see Explanation frames). An app with no main navigation, or a request about one part,
stays one canvas.

**`flowOnly: true`** draws a screen in the user flows only. A journey has edge cases a user rarely meets; they belong on
the path, and a dozen near-identical edge cases side by side in Grouped Screens stop being comparable.

## Holds for an app as it really is

The capture refuses pictures that look broken. A few real states look broken on purpose, and the screen says so:

- `brokenImages: ["<part of the image's address>", ...]`: images here never load because the app is broken there, and the
  broken image is the finding. Name each image by a part of its address (the capture prints them); an image it does not name
  still fails the frame, and the check's verdict lists every frame shown broken this way, so the hand-over says it.
  `brokenImages: true` covers every image of the screen and is listed the same way. A flagged screen where every image loads
  fails, because the flag is out of date. An image from an outside service that only fails in the capture is not this: let
  its host through with `allowReads` in `design-canvas/settings.json` instead.
- `sparse: true`: the page is genuinely under the blank-page floor (one gray line on white). Its claims still have to
  pass.
- `animated: true`: the surface never settles by design (a pulsing skeleton, rows whose video plays), so the
  two-identical-shots proof is impossible. One shot is accepted; every other check still applies. What moves between its
  tries is left out of what changed, so only a change elsewhere sends it to the review queue.
  It still waits a few seconds for loading placeholders to go first.
- `loading: true`: the frame is a loading state (skeletons, a spinner): it is photographed with its placeholders instead of
  waiting for them. Every other frame waits for its placeholders, in the page and in every frame it mounts. A frame whose
  `network` rule holds a request is a loading state already.
- `fullPage: true`: photograph the whole page, for a frame whose design is the whole page (a long form, a landing page).
  Every other frame is one viewport. A frame with a dialog, sheet, menu or popover open is one viewport whatever it asks,
  and the capture says so. `oneViewport` from older declarations changes nothing.
- `scopeWords: ["Visitors", "Bounce rate"]`: the frame is the smallest part of the page that prints all these words, with
  room around it. The picture is cropped to it and only its words are kept, so the switch to the original compares an option with that
  surface and not the page around it. The question map writes it from `today.within`.
- `frozen: true`: the state no longer exists in the app, and the picture on file is its last true photograph. The capture
  and the live Open check skip it.

How tall a picture is belongs to the capture: one viewport, unless the frame asks for `fullPage` (then the whole page, capped
at 8000px), and never more than one viewport with a dialog, sheet, menu or popover open.

## Overlays: `forbid` and `dismiss.json`

A real app brings back its first-run and promo overlays in the capture browser, because their dismissals live in
web storage and the capture origin has dismissed nothing. Two tools, used together:

- **`forbid`** on the canvas lists overlay text that must appear on no frame ("Welcome to", "Don't show this again").
  It is read from the whole document, so an overlay behind an open dialog still counts, and every polluted frame fails.
- **`design-canvas/dismiss.json`** says how to get rid of them, and the capture, the explorer and the check all do it.
  Three kinds of step: a `localStorage` or a `sessionStorage` seed planted before the app's scripts run (sessionStorage for
  an app that keeps the dismissal for the tab's session only), and a `click` on a button or link by its exact accessible
  name (`within` narrows it to a CSS selector). A click is pressed whenever its button shows: after every load, before
  every picture, and before every press a tool makes on the page, so an overlay that comes up seconds after load (once a
  camera connects, say) is closed before the press it would cover. Watching costs one visibility check per declared click
  per press, and nothing between presses.

```json
{ "*":        [ { "localStorage": { "promo-dismissed": "1" } } ],
  "camera":   [ { "sessionStorage": { "updateLater": "true" } }, { "click": "Later" } ],
  "trips":    [ { "click": "Got it" }, { "click": "Maybe later", "within": "[role=dialog]" } ] }
```

`"*"` applies to every canvas, a slug to that canvas only, and a bare array is `"*"`. The tools print which clicks fired.
A seed is often keyed by the signed-in account (`user-welcomed-908`): seeds written under one account do nothing for
another, and its popup comes back. The file is the project's own: never overwritten by an install. An install into a
worktree that has none copies one from another worktree of the same repository: the one whose canvas uses the same saved
session (`storageState`, compared by path) when this canvas's settings already name one, else the newest. The install
names the file it copied, and when it could not match the session it says the seeds may be another account's and which
id they end in. A step whose target is hidden by an open dialog (aria-hidden) names that dialog in its failure, which is
the usual sign of a seed for the wrong account. It is committed with the canvas when
the canvas is shared. Next's dev indicator needs no step; the capture
hides it before every shot.

## Devices: `device`, `devices` and `twin`

A canvas can hold desktop, tablet and phone screens. `device: "tablet"` or `device: "phone"` on a screen puts it on that
device; absent means desktop. The viewport comes from `devices` on the canvas
(`{ tablet: { w: 1024, h: 768 }, phone: { w: 390, h: 844 } }`; desktop falls back to `viewport`, tablet to 1024 by 768,
an iPad held landscape), so a tablet or phone screen has no `viewport` of its own. A frame without a picture yet is drawn at the size its picture will have: its own `viewport`, else the size of the pictures already taken on that device and fold, else the declared size, else a phone in portrait (402 by 874) or a tablet in landscape. A switch above the tabs picks the device
(desktop, tablet, phone, in that order) and filters every view and its comments; it is always there, and a device with no
screens says how to ask for them. A screen's label does not say "tablet" or "phone".

Where a device's tab holds more than one kind of that device (a regular phone and a foldable's two folds), the canvas names
every frame there itself, "<device>: <screen>", and puts each state's versions together: the regular device, then folded,
then unfolded. Two optional names say which devices these are: `devices: { phone: { w: 402, h: 874, name: "iPhone 17 Pro",
foldable: "Duo" } }` gives "iPhone 17 Pro: Home", "Duo Folded: Home" and "Duo Unfolded: Home"; without them the canvas
writes "Phone", "Phone Folded" and "Phone Unfolded". Device words already in a label are taken out, so write the screen's
own name.

Never put tablet screens on the desktop with a tablet `viewport` and a label that says so: declare them `device: "tablet"`,
and the switch shows them on their own.

A phone or tablet frame is taken with a mouse unless `design-canvas/settings.json` says otherwise:
`"devices": { "phone": { "touch": true } }` takes that device's frames as by touch, so the page's touch styles apply (no hover,
a coarse pointer) as on a real phone. It changes pictures, so it is off until a project asks for it.

Orientation is per screen. The canvas's tablet size is one orientation (landscape unless `devices.tablet` says otherwise); a
tablet screen that shows the other one gives its own `viewport` (`{ w: 768, h: 1024 }`). That is the one-off `viewport` is
for, and the duplicate rule counts the size, so the same page in both orientations is two frames, not a repeat.

`twin: "<id>"` names the same screen on another device, and is rarely needed: the canvas links the same page in the same
state on each other device by itself and draws a shortcut under the frame for each device that has one. Two screens are the
same page when they have the same app, route (its query in any order), pin (`state`), data rules (`network`) and planted
storage (`storage`); they are the same state when they press the same steps (an exploration frame: the same option and
state), else when they have the same `label` and their `expect` lines do not contradict, else when the same `expect` lines
prove both and their last press is the same control. Only frames of one tab family are linked: Grouped Screens and User
Flows together, explorations together. The originals behind the switch and explanation frames have none. A foldable phone's
two folds are one device: a desktop or tablet frame jumps to the unfolded one. A state with no match on a device has no
shortcut there, and a canvas of one device has none. Write `twin` (on either side, once) only to link screens the rule
cannot see, such as a phone page at another route, or to choose between two equally close frames: a declared twin always
wins, and the check prints a line naming the frame it linked when two fit equally. Twins are read through a shared twin, so
a tablet and a phone screen that both name the desktop one jump to each other too.

Tablet and phone screens come from the explorer like desktop ones. When a canvas declares `devices.tablet` or
`devices.phone` (or the run passes `--tablet` or `--phone`, with a size: `--tablet 768x1024`), each of its pages is explored
again at that size: its states are written with `device: "tablet"` or `device: "phone"`, ids ending in `--tablet` or
`--phone`, no `viewport` of their own, a state reached by the same presses as a desktop one as its `twin`, and the sizes in
the output's `devices`, which the canvas file snap declares spreads into the canvas. `--no-tablet` and `--no-phone` leave a
device out.

`viewport` on a screen is for a genuine one-off, such as the other orientation. Never use it to make a frame taller: a long
page asks for `fullPage`.

## A step the app cannot show: the explanation frame

A journey does not end at this product's edge: a person signs in on an identity provider's page, a step happens on a phone, a
confirmation arrives by email. Skipping the beat draws a product that skips a step, and a stand-in for a third party's page
is not allowed. The honest node is an explanation frame:

```ts
{ id: "provider-sign-in", label: "Provider Sign In", note: "Signing in on the provider's page",
  explain: "The person signs in with a work account on the provider's page, then comes back to the trip list." },
```

The rules:

- `explain` is the body, `label` is the step's name, and there is no `route`: nothing to open or photograph.
- Flows only. No `kind`, never inside an exploration.
- No claims: nothing is captured, so nothing can be proved.
- Edges into and out of it follow the normal edge-label rules.
- Keep the body to a few sentences, about 45 words: the panel is a fixed size and cuts off what does not fit.

`explainKind` says which of three truths it is, and each has its own chrome:

```ts
// A third party's surface, not ours to draw. Dashed panel footed "Outside this app". The default.
{ id: "provider-sign-in", label: "Provider Sign In", note: "…", explain: "…" },
// Ours, but not capturable from this repo (another repository, an email, the mobile app). The same dashed panel, footed
// "In this product, not capturable from here".
{ id: "trip-email", label: "Trip Confirmation Email", note: "…", explain: "…", explainKind: "product" },
// A boundary node: the step continues in another canvas of this project. A white card with an Open Canvas button.
{ id: "trip-complete", label: "Finish in Trips", note: "…", explain: "…", explainKind: "canvas:trips" },
```

Use `"canvas:<slug>"` for real in-app crossings only; it is how canvases connect instead of duplicating each other.

## Open is derived, never written

Open comes from the frame's own route plus a pin, steps or network rules. Any hand-written `opens`, on any frame, is
refused: it is an address nothing proves. A state that needs a working Open is captured live on its route. A page that
films needs no stand-in in the app. The capture browser has Chromium's fake camera, and `cameraFeed` in settings.json (a
`.y4m` or `.mjpeg` inside the project; settings refuse a clip whose real path, links followed, lies outside it) changes
what it shows. Open plays the same clip: every frame's Open goes through the canvas server, which signs the opened page in
with the saved session and, in a project that names `cameraFeed`, gives it one camera, named "Design
Canvas Camera", playing that clip with the permission granted. So Open lands on the frame's screen in any browser, one with
no camera or a denied prompt included. The check proves Open in a browser with no fake camera and no granted permission, as
a reviewer's may be.

## The switch to the original screen: `redesigns`

Every frame carries a switch under it, in Grouped Screens, User Flows and on exploration options (a real screen shown around
the options, `context`, has none: it is the app as it is). A frame linked to an original screen flips in place to it: the
picture becomes the original's shot at the frame's size, the caption reads "Original: …" (in the views that name their frames:
Grouped Screens and the Exploration tab; User Flows names none), Open lands on the original screen, and a second press brings
the redesign back. A frame linked to none flips the same way (its caption "Original: …", its switch solid), and in place of a
picture shows a note the frame's own size: "No original version" over "If this screen existed before your changes, how it looked shows up here", with "Add Original" and "Copy" under it. The agent often cannot know whether a
screen had an original; the reviewer can, and "Add Original" asks the waiting agent for it. The switch's hint is the same on every frame: "Show the
original version", and "Show the redesign" while flipped. The original screens are frames of a **reference flow**
(`reference: true`): captured like any flow, drawn in no view.

**On an exploration.** An exploration that compares with the original design (a question with `compare: true`, or a
hand-written exploration with an `original`) links its option frames; on any other, every option's switch shows the note that there is no original version.

- `redesigns` names a screen of the original app in the same state, never the nearest page; the preflight fails an unknown id
  and one that names an exploration frame. `null` records that the original app has nothing like this frame: its switch shows the
  note.
- An exploration that does not compare names no `original` and no `redesigns`, and nothing waits on the original design.

**On Grouped Screens and User Flows.** A redesign's canvas shows the redesigned app, and each of its frames flips to the
original screen it replaces. A canvas made for a redesign carries every original by default, unasked. It declares
`redesign: true` on the canvas from the start (`snap.mjs --redesign` writes it when it declares the canvas). Each redesigned
frame gets a frame of the reference flow built from it (its route, data rules and claims, on the original app, with the
original's own `steps` where its presses differ; the explorer's frames get theirs by mapping over `explored.flows` in the canvas
file), and a screen the redesign adds gets `null`. Nothing moves to Exploration for it.

- `redesigns: "<original frame id>"` names a frame of a reference flow, in the same state. The preflight fails an id that is no
  frame of the canvas, and one that names a frame the canvas draws itself.
- `redesigns: null` records that the original app has nothing like this frame: its switch shows the note, and the preflight lists
  it.
- No `redesigns` on a canvas that declares `redesign: true` or holds an original (a frame names one, or a reference flow holds
  a frame no exploration compares with) is refused by the preflight and the check, in one line naming every such frame (an explanation frame
  excepted). On any other canvas it shows the note, until the reviewer says the screen had an original.
- An original frame no frame names is listed by the preflight as a note: no switch shows it.

Both: a link is never dropped silently. The capture records each frame's link in the manifest (`today`); a frame that had one
and drops it fails with the id to put back (on Grouped Screens and User Flows, while that original frame is still declared). A
frame named in `successors` inherits the link of the one it replaces. A link set by mistake is dropped on purpose, on the
same id: `redesigns: null` with `dropsOriginal: "<the id it had>"`; the frame keeps its notes, likes and marks, and the
capture forgets the link. `null` alone never drops a link. A frame being captured whose original frame has no
picture yet brings it into the run.

### The original app on a port of its own: `apps` and `app`

A redesign usually changes the code the original screens came from, so the original is the app at the commit the redesign
branched from, served beside it as a server of its own (a production build on another port). Name it once in
`design-canvas/settings.json`, and say on the reference flow that its frames are taken from it:

```json
{ "appUrl": "http://localhost:3100", "apps": { "original": "http://localhost:3101" }, "storageState": "design-canvas/auth-state.json" }
```

```ts
flows: [
  /* The original app: drawn in no view, each frame the "before" of a redesigned frame. */
  { id: "trips-original", title: "Original", note: "The original trip pages", reference: true, app: "original", edges: [],
    screens: [
      { id: "trips-original-list", label: "Trips", note: "The trip list", route: "/trips", expect: ["Trips"] },
      { id: "trips-original-filter", label: "Filter Open", note: "The filter, open", route: "/trips",
        steps: [{ click: "Filter" }, { waitText: "Status" }], expect: ["Status"] },
    ] },
  { id: "trips", title: "Trips", note: "Finding a trip", edges: [ /* ... */ ],
    screens: [
      { id: "trips-list", label: "Trips", note: "The trip list", route: "/trips", kind: "Pages", expect: ["Trips"],
        redesigns: "trips-original-list" },                // same route and data rules: a direct link
      { id: "trips-filter", label: "Filter Panel", note: "The filter panel, open", route: "/trips", kind: "Panels",
        steps: [{ click: "Refine" }], expect: ["Refine trips"],
        redesigns: "trips-original-filter" },              // the original is reached by its own presses
      { id: "trips-saved-views", label: "Saved Views", note: "Views kept for later", route: "/trips/views", kind: "Pages",
        expect: ["Saved views"], redesigns: null },        // the original app has nothing like it
    ] },
],
```

- **`apps`** names each other app by a name of lowercase letters, digits and dashes, with its address. It is never the
  address of `appUrl`.
- **A phone app's original is another app on the same phone.** In an iPhone or React Native project, an app in `apps` is
  the other app installed beside the redesign on the same simulator, named by a `simulator` block in the words of the
  project's own (no `device`: it is photographed on the project's phone), and its folder when its driver needs one:

  ```json
  { "simulator": { "driver": "rn-probe", "bundleId": "com.example.prototype", "metroPort": 8112, "device": "<udid>" },
    "apps": { "original": { "worktree": "../shop-original",
                            "simulator": { "driver": "rn-probe", "bundleId": "com.example.shop", "metroPort": 8081 } } } }
  ```

  `bundleId` is required: the run brings that app to the front before its frames. `driver` says how its pages are reached:
  `rn-probe` (route names and params from a fresh navigation stack, presses, the canvas's part mounted in that app, which needs
  its folder as `worktree`: the part there talks to that folder's own canvas server), `xcuitest` (the installed app driven by
  its accessibility tree, no code of the canvas in it, so each page is reached by `steps` from the screen the app opens on),
  or `link` (deep links from its `linkBase`). `metroPort` is the port Metro serves that app's bundle on, when not 8081 and not
  in its scripts; the project's own `simulator` block takes it too. `{ "worktree" }` alone names the folder and nothing to
  reach the app with yet. A web project refuses an object here: its other app runs on a port of its own.
- **An original reached by its route name alone is safe only for a page that takes no params.** A page that reads what its
  caller passes (an id, a record, a mode) opens from a fresh stack with nothing passed: it shows an empty form, the wrong
  record, or React Native's red error screen, and the capture fails the red screen by its error's first line. Reach such a
  page by `steps` from the screen that opens it, the way a person gets there.
- **`app: "<name>"`** on a flow (or on one screen) says its frames are photographed and opened on that app. Each frame keeps
  its own `route`, `steps`, `network` rules and claims, all read on that app: the redesign's presses often do not exist in
  the original code, so an original frame reached by presses has its own. Data rules keyed by an operation's name work on
  both apps. Its claims are not checked against this checkout's locale files: that app ships its own commit's copy. A
  frame taken from another app lists no `source` of this checkout; what it is built from lives in the other commit.
- **Ids.** Name the reference flow `<canvas>-original` and its frames after the frames that redesign them
  (`trips-list` and `trips-original-list`).
- **The capture, the preflight's `--live` pass and the check** open each frame on its own app. Each app must answer before
  anything is photographed. The saved login (`storageState`) is read by the tools only, from the settings; the first frame of
  each app is opened alone first, and a sign-in redirect there stops the run in seconds with the one command that logs in on
  that port and keeps the project's own login in the same file:
  `node <skill>/tool/sign-in.mjs --url <that app's sign-in address> --keep`, which keeps the project's own login in the file.
- **On a phone**, the device capture opens the project's own frames first and then each other app's frames together, that app
  brought to the front first, each through that app's own driver; an app whose driver cannot open fails its own frames only.
  A run that names one frame (`--only`) brings its original along when that has no picture yet, as on the web. The check
  proves each Open on the app the frame is taken from, and Open on a flipped frame opens the original on the phone.
- **Open.** The canvas server opens a door to each other app, a port of its own on this machine that passes that app
  through and replays a frame's steps and data rules there, as the canvas server's own address does for the project's app.
  Open on a flipped frame lands on the original screen through that door, signed in with the saved session, and on the
  original app's own address only while no door is open. A door opens when the server starts, and when settings name a new app
  while it runs.

## A state no URL reaches: `steps`

A dialog opened by local state, a menu, a tab, a field with something typed in it has no address. A screen says what a
person does before the shutter. Open goes through the canvas server, which replays the presses on the route
(`tool/server/proxy.mjs`). Where a project has a `?canvas=` pin for the state (`state:`, a review-only flag kept as a local
line), Open lands on the pin with nothing pressed:

```ts
{ id: "task-edit-dialog", label: "Edit a Task", note: "The dialog today", route: "/tasks",
  state: "task-edit-open",                            // the pin Open lands on, in project/states.ts
  steps: [
    { closeWelcome: "Got it" },                       // a first-run dialog, pressed only if it is showing
    { click: "Edit" },                                // a control by its accessible name
    { waitText: "Edit Task" },                        // until this text is on the open surface
  ],
  expect: ["Edit Task", "Due date"] },
{ id: "task-title-typed", label: "A Title Typed In", note: "The field filled and confirmed", route: "/tasks",
  steps: [
    { click: "Edit" },
    { fill: "Title", with: "Call the venue" },        // a field by its label, placeholder or accessible name
    { press: "Enter", on: "Title" },                  // a key, optionally in a field
    { waitText: "Saved" },
  ],
  expect: ["Saved"] },
```

- **Eight types.** `click`, `fill` (with `with`), `press` (with `on`), `waitText`, `closeWelcome`, `hover`, `scroll` (with
  `to`) and `waitFor` (with `seconds`). An unknown type, two types in one step, a key a type does not take, or more than
  twelve steps throws, with the screen and the position, in the capture, and the preflight.
- **`click` finds a button, link, tab, menu item, option, checkbox, radio or switch by its exact accessible name.** `role`
  narrows it, `within` (a CSS selector) scopes it, `nth` (from 0, or `-1` for the last) picks one. Several matches and no
  `nth` is an error.
- **A target is a name or a selector.** `click`, `fill`, `hover`, `scroll`, `waitFor` and `press.on` take an exact
  accessible name or `css=<selector>`, handed to Playwright's CSS engine (`css=[data-testid=new-task]`,
  `css=button:has-text("Save")`). `role` is refused on a selector. Any other Playwright engine prefix (`text=`, `role=`,
  `xpath=`, `id=`, `data-testid=`, `internal:*=`) is refused, since it would be read as a name no control has, and so is a
  selector written without `css=` (`[data-testid=go]`, `button:has-text("Go")`, `>> nth=1`): to wait for words, use
  `waitText`.
- **`hover` leaves the pointer on its target**, so a hover state or a tooltip's trigger is what the picture shows. The
  pointer arrives from outside, as a person's does, so a tooltip that the previous press closed opens again; after another
  hover it goes straight on, as along a hover menu, which leaving would close. A target that never shows fails the step, as
  a click's does. Wait for a delayed tooltip with `waitFor`, not with a clock.
- **`scroll` brings its target to the top of what scrolls around it.** With `to`, the target is the scroller and is set to
  that many pixels from its top. On a phone a scroll step must move the page: a target already on the screen, or inside a bar
  that never scrolls, fails the frame. Point it at something below the first screen.
- **`waitFor` waits until an element is showing**: 30 seconds unless `seconds` says (1 to 300). A press already waits ten
  seconds for its own target, 25 on a frame's first step. `waitText` waits 15 seconds (25 as a frame's first step) unless its
  own `seconds` says, on the web and on a device: `{ "waitText": "Ready", "seconds": 40 }`. `seconds` is the most a wait
  takes: on a page that sits completely still while other frames of it wait on the same step, the wait ends after 30
  seconds of stillness (`--full-waits` keeps every wait whole).
- **A step that cannot be done is final.** Nothing there, two there, the text never came: the capture lists it apart from
  failed claims and does not run it again. It says what the page had (how many matches, hidden ones and why, matches inside
  child frames; for a target under aria-hidden, the open dialog that hides it, by its title or first words) and writes the page
  as the step left it to `rounds/<slug>/failed/<id>.webp`, a picture for whoever fixes the step that the canvas never shows.
  An explore run whose page fails writes `rounds/<slug>/failed/explore-<page>.webp` the same way and names it on its FAIL line. Capture the frame alone with `--only <id>` to tell a stale declaration from a slow server.
- **Steps that change nothing fail.** A frame with steps and no claim whose page is the same after its steps as before the
  first one is not written: it fails as `steps-no-change` and says to check the step targets. On the web the page is the
  same when its picture, fields, scroll and elements are; steps that only wait (`waitFor`, `waitText`, `closeWelcome`), and a
  frame with a claim (`expect`, `expectSelector`, `expectMissing`), network rules of its own, `fleeting` or `animated`, are
  not judged this way. On a phone the screen gets up to 5 seconds to change after the last step, steps that only wait or
  scroll are not held to it, and the line names a step that picked one of several same-named controls by `nth`, the usual
  cause. Give a frame whose steps change nothing on purpose an `expect`.
- **`waitText` reads the same surface the claims do.**
- **On a phone or tablet a target is a name, `tag=<test id>`, or `text=<words>`**: the control whose name holds those words,
  whole and in order. It names a row by its steady part ("Device" of a row named "Device Not Connected"), which the device
  explorer records for a control whose name carries a status or a number, after a steady test id, each step checked to find
  that one control when it is recorded. Steps recorded before keep working; the web refuses `text=` as before.
- **`closeWelcome` is a condition, not a press**: with a string it presses that button if it is showing; with `true` it
  performs the click steps of `dismiss.json`.
- **The capture and the check's Open pass run the same steps** through `steps.mjs`. The claims are about the page after
  them, and editing a screen's steps recaptures it.
- **Open shows its progress** (`tool/server/open-progress.mjs`): a press on Open is answered at once with the canvas's
  progress page while the canvas server gets the page from the app; the page then loads the app's page in its place, and
  while the frame's presses replay the same card covers the page, step by step, and is gone before the hand-over. A tool's
  visit (the check's Open pass) and a typed address go straight to the app, with no page and no card.
- **Open replays the steps in the viewer's own browser** (`tool/server/open-replay.js`) the way a keyboard and a pointer
  would. It presses only once the page has settled, its text resting and its own requests in, as the capture waits (a
  read still arriving can reset the field the next step fills), then keeps the capture's short beat between steps. It finds
  a control as the capture's `getByRole` does: by its own role (a button given `role="radio"` is a radio), by its whole
  accessible name (its label, `<label for>` included, for any control; its content only for roles that take it, never for
  a combobox or a field; parts hidden from readers left out), in the same roles when the step names none; a field also by
  its label or its placeholder, as `getByLabel` and `getByPlaceholder` find a date input or a labeled editable area; a
  `css=` target whatever readers are told. Two matches and no `nth` stop the step, as they stop the capture's. It presses
  a control only once it is enabled, scrolling it into view only when it is not in view, and a `waitText` reads the open
  dialog stack as the capture's does. A `fill` selects the field and types (`beforeinput`, then
  the browser's edit); a `press` does what the key does (Enter submits the field's form, presses a native button or follows
  a link, Space presses a native button, Tab moves the focus; an ARIA `role=button` acts only through its own key handler,
  as in a browser). While the steps run and for ten seconds after, a clipboard write the browser refuses still resolves, so
  a Copy button that fetches its link first still reaches its confirmation; the capture's browsers hold the clipboard write
  permission, never read. The check visits such an Open, straight, never through the progress page, without that permission and waits as the capture does: until the
  replay has finished pressing and every one of the frame's rules was asked for, then one claim budget (two while
  placeholders still show), at the frame's own size. A miss says what the page showed instead and what the replay answered;
  a step that missed names the controls showing and what became of the last field it filled.
- **`fleeting: true` is a state that lasts a moment after the last step**: a check that says "Copied" and turns back after
  a second or two, which every wait for a settled page outlasts. The capture, the preflight's live pass and Open hold the
  moment as soon as the frame's claims (and its `expectSelector`) show, never before: the page's timers set until then never fire, so
  the confirmation stays while the picture waits for its fonts and images. Timers the page sets afterwards run as usual,
  and the held page is the frame's own, never another frame's. Only a frame with steps may declare it:
  ```ts
  { id: "link-copied", label: "Link Copied", note: "The check after Copy Link", route: "/tasks/7",
    steps: [{ click: "Copy Link" }], fleeting: true, expect: ["Link copied"] },
  ```

## What the page's data does: `network`

A list that is loading, one that failed to load, one with nothing in it and a save the server refused exist only while the
data is late, refused or empty. A screen says what its page's data requests do while the picture is taken, and nothing in
the app has to know:

```ts
{ id: "tasks-loading", label: "Tasks Loading", note: "The list while it loads", route: "/tasks",
  network: [{ hold: "TaskList" }],                               // never answered: the loading state
  expect: ["Tasks", "Loading tasks"] },
{ id: "tasks-error", label: "Tasks Not Loaded", note: "The list when the read fails", route: "/tasks",
  network: [{ fail: "TaskList" }],                               // a GraphQL error: the failed state
  expect: ["Could not load tasks"] },
{ id: "tasks-empty", label: "No Tasks Yet", note: "The list with nothing in it", route: "/tasks",
  network: [{ answer: "TaskList", data: { taskList: { data: [], totalRecords: 0 } } }],
  expect: ["No tasks yet"], expectMissing: "Task 1" },
{ id: "archive-refused", label: "Archive Refused", note: "A save the server refused", route: "/settings", steps: [ /* ... */ ],
  network: [{ answer: "ProjectArchive", data: null, errors: [{ message: "refused" }] }],
  expect: ["Could not archive"] },
{ id: "projects-loading", label: "Projects Loading", note: "A REST list while it loads", route: "/projects",
  network: [{ hold: "/api/projects" }],                          // any fetch or XHR whose address contains /api/projects
  expect: ["Loading projects"] },
```

**A capture never writes, by default.** Every context a tool opens aborts every write no rule answers: a mutation, an
operation whose type cannot be read, and, outside GraphQL, any request that is not GET, HEAD or OPTIONS (uploads, REST calls, server actions,
popups, service workers). Only the canvas's own API gets through, plus any address containing a part listed in
`allowWrites` in `design-canvas/settings.json` (a POST that only reads, such as a session check). Each blocked request is
named once, the run ends with the count, and every frame whose page sent one says so at the end of its own result line
(`; the write guard held POST /api/upload x1, so the page got a network error instead of an answer and its picture may show
an error`). Such a frame can still pass its claims with an upload error or a Retry button in its picture: answer the request
with a rule (`{ answer: "/api/upload", data: {...} }`), or list it in `allowWrites` when it only reads. A capture against a shared account would otherwise leave records that look like
real activity. A canvas for a throwaway sandbox nobody else uses may declare, once:

```ts
export const CANVAS = { /* ... */ network: [{ writes: "allow" }], flows: [ /* ... */ ] }; // saves reach the server
```

- **Four rules, one key each.** `hold` (never answered), `fail` (a GraphQL error; `message` is the text the app may print),
  `answer` (with `data`, `errors` or both) and `writes` (canvas level only). At most twelve rules; an unknown rule, two kinds
  in one rule, an operation named twice, `writes` on a screen, or an `answer` with nothing to answer throws, in the capture,
  and the preflight.
- **A value with a `/` names part of an address** instead of an operation and matches any fetch or XHR whose address
  contains it, whatever its method. A value without one is an operation name and matches only a GraphQL request that
  names it: `{ answer: "chunks_upload" }` never matches `POST /api/chunks_upload`; write `{ answer: "/chunks_upload" }`. `fail` answers it with HTTP 500, `answer` with HTTP 200 and `data` as the body. A
  request the app's server makes (a server component's fetch) never passes through the browser and cannot be held; pin that
  state in the app instead.
- **An `answer` gives every field its operation selects**, null where the page should show nothing. The preflight reads the
  operation from the project's documents and refuses an answer that lacks a field, naming the frame, the operation and the
  field; a field under a variable `@include` or `@skip`, a `@client` field and `__typename` are never required. A rule on a
  part of an address needs a `/` (`/files/chunk_upload`); a name with none matches GraphQL operations only, and the
  preflight notes one that names no operation in the source.
- **Answer every read that carries the record.** A client cache that keeps one copy per record (a normalized GraphQL
  cache) lets a later real answer, say a list that holds the same item, overwrite what an `answer` rule gave, so the state
  shows after the steps and is gone by the picture. Answer each read that returns that record with the same data. The
  capture's miss line names the unanswered reads when this happens.
- **An operation is named the way the app sends it**: the request's `operationName`, or the name after `query` or
  `mutation` in its document. Exact and case sensitive. A request with no name, a persisted query with no text and a batch
  cannot be matched.
- **An answer comes back in the form the request accepts**: JSON, or, for a client that accepts only `text/event-stream`
  (GraphQL over SSE), one `next` event and `complete`. Open's replay applies the same rules in the page itself, to a fetch
  or XHR whatever its body is (a string, a `Request`, bytes, a file), with the same status and body as the capture's, and
  answers a moment later in a task of its own, as a network answer arrives.
- **A screen's own rule is a claim: the page must ask for the operation.** A hold that matches nothing would photograph the
  live list under a Loading label, so a rule the page never triggers fails the frame. The canvas-wide rules prove nothing.
- **A rule that matched no request in the whole run is named at the end of the capture**, a canvas-wide one included (it
  counts as matched when a picture on record matched it, so a run of a few frames does not flag it). For a value without a
  `/`, the line says it was read as an operation name and, when a page sent an address containing it, names that request
  and the rule to write instead.
- **The rules go on the frame's own page**, so one frame's held request cannot reach a frame in another lane. A held
  request is aborted before its page closes, because a browser releases what it still holds when the page goes away.
- **A frame with a hold does not wait out the loading placeholders it asked for.** A frame that fails or answers a request
  still waits for them.
- **Rules are part of the picture's identity**: a loading, an empty and a failed list share one route and are three
  pictures. Editing a screen's rules recaptures it.
- **Service workers are blocked** whenever a frame or the canvas declares rules, because a worker answers from itself.
- **Open's hover text says so**: "The picture holds back, fails or answers some of the page's data". Open lands on the real
  page, where the real data answers.
- **What lanes still share** is the browser's storage and cookies. An app that persists query results, or steps that persist
  a view choice, can leave it for another lane's frame (trap 43); `--lanes 1` shows whether that is the cause.

## Storage and time: `storage` and `clock`

An app that keeps its state in the browser (a budget in localStorage, the open tab in sessionStorage) reaches that state by
data, not by a route, and an app that prints dates draws a different picture every day. A screen says both:

```ts
{ id: "budget-over", label: "Over the Plan", note: "October, $40 over the plan", route: "/",
  storage: { local: { "pocket.v1": { file: "design-canvas/seeds/over-plan.json" } }, session: { tab: "history" } },
  clock: "2026-10-31T09:41:00",
  expect: ["$40 over"] },
```

- **`storage`** holds `local` and `session`, each a map of key to value. A value is the stored text itself, or
  `{ file: "<path>" }`: a file inside the project whose contents are the text, for a value too long to write in the
  declaration. It is planted before any of the app's scripts run, on a fresh context, so no frame sees another's.
  Such files live in `design-canvas/seeds/`; `design-canvas/project/` holds only the adapter files, and the start check refuses
  anything else there. The project-wide sample is written by `tool/sample.mjs` (SKILL.md, the sample data), never by hand: the
  start check refuses a file in `design-canvas/seeds/` planted from `settings.json` that the tool did not build, or that was
  edited after it, unless the value is `{ "file": "<path>", "theirs": true }`, data the reviewer gave, planted as given. Data the app's own stored state needs (a saved exchange rate, a last-sync time) goes into the seed, so
  the page does not fetch it from another service on every load.
- **`clock`** is an ISO date or time (`"2026-10-31"`, `"2026-10-31T09:41:00"`, with a zone if it matters). The page believes it
  is that time while the picture is taken.
- **For every frame**, `design-canvas/settings.json` may hold the same two keys (`"storage"`, `"clock"`); a screen's own
  `clock`, and a screen's own value for a storage key, replace the project's.
- Both are part of the picture's identity, like `network`: the same route with two seeds is two pictures. Prefer a route,
  then `steps`, then `storage`, then a named `state`: each later one reaches less of what a person could do to get there.

## Variants of one component: `variants`

Comparing several variants of one component needs one in-app route that reads `?variant=` and one frame per value. Say it
once, on the screen:

```ts
{ id: "filter", label: "Filter Bar", note: "One shape of the filter bar", route: "/lab/filter",
  variants: ["chips", "tabs", "menu"],          // or a count: variants: 4  (1, 2, 3, 4)
  expect: ["Filter bar", "Shape {variant}"], source: ["app/lab/filter/page.tsx"] }
```

The declaration expands, in place, into one ordinary screen per variant:

| | |
| --- | --- |
| id | `filter-chips`, `filter-tabs`, `filter-menu` (a count gives `filter-1` to `filter-4`) |
| route | `/lab/filter?variant=chips` (joined with `&` when the route already has a query) |
| label | `Filter Bar Chips` (each word capitalized) |
| everything else | inherited: `kind`, `note`, `source`, `state`, `steps`, `redesigns`, `expect`, `sparse` and the rest |
| `{variant}` | in `expect`, `expectMissing` and `expectSelector`, replaced by the frame's own name |

- **The app owes one thing**: the route reads `?variant=` and renders that variant.
- **Each variant is an ordinary frame**: captured, stamped, claimed, commented on, opened at `?variant=<name>`. Two
  variants that come out as the same picture fail, because the page ignores the parameter.
- **They sit together** in declared order, in the flow, section or exploration that holds them; in an exploration they are
  numbered like options.
- **Two to twelve variants, named with lowercase letters, digits and dashes.** A duplicate, a name with a space, a route that
  already carries `?variant=`, a `twin`, and an explanation frame are refused.
- **A variants screen draws no arrows.** An arrow, `under`, `redesigns`, `twin` or `original` that names the
  expanded-away id (`filter`) is refused, with the frames to name instead.
- **Adding a variant is one more name**; existing frames keep their ids and their comments.

Every reader goes through one function, `expandVariants` in `core/variants.ts`, so none of them can disagree.

## A frame that leaves: `successors`

A comment is pinned to a frame, and a frame that leaves the declaration takes the only place its pins can be seen. So a
frame with a note on it stays declared until the reviewer approves the note. A frame that was renamed, the same screen under
a new id, names its new id at the canvas's top level:

```ts
successors: {
  "task-list": "tasks-overview",   // a renamed frame: its comments follow it
  "retired-tab": null,             // the same as no entry: the frame stays until the reviewer approves its notes
},
```

- **The capture moves them before it does anything else.** The pin keeps its rectangle, its words, its thread and its
  consumed state; `movedFrom` records where it sat.
- **A frame that is gone with a note on it and no entry refuses the run**, read or not, worked or not, in the capture
  (exit 2, nothing touched) and the preflight, each naming the frame and the ids. A like or a dislike is not a note: a
  verdict goes with the option it judged.
- **`null` is the same as no entry.** A chain (`a: "b"`, `b: "c"`) is followed to the frame that is still declared.
- **Two ways out without an entry.** A section taken out with `explore-map.mjs --remove` takes the notes on its frames with
  it, each listed, and so does one exploration frame recorded with `--remove-frame` before it leaves the declaration.
  `explore-map.mjs --retire` hands each worked note whose fix is shown on one of the canvas's own screens
  (`drain.mjs --shown-on`) to the first of those frames still declared, where the reviewer approves it. A note that asked
  for its frame to go is marked with `drain.mjs --removed`, which closes it; a
  hand-written frame is taken out of the declaration first (on a canvas with a question map, an exploration frame first
  with `--remove-frame`). A frame the explorer made (one of `generated/<slug>.json`) is never edited out of the canvas file: that same
  `drain.mjs --removed` takes it out of the explorer's output and records it in `generated/<slug>.removed.json`, which every
  later explorer run honors, so the next snap leaves it out. A hand-written frame that stood for it with `explored` stays.
- **An entry is data about the past** and may stay forever; the preflight says when one has nothing left to move.
- **A rename keeps its review state.** The capture moves the frame's place in the waiting queue to its successor.
- **Otherwise the frame stays in place** until the reviewer has approved the notes on it.

## The question map, and what `snap.mjs --explore` writes from it

A new exploration is not declared by hand. It is a map, `design-canvas/project/explore/<slug>/map.json`, and the option
files beside it; `snap.mjs --explore <slug>` writes the declaration from them (`generated/explore-<slug>.json`, read by
`project/canvases/<slug>.ts`). `explore-map.mjs --canvas <slug> --check` says whether the map is whole, each option's
requirement plan included; `--print` shows the sections in chat, each option in two or three lines from its plan; `--plan
<question>/<n>` prints one option's whole plan, only when the reviewer asks to see it. A map whose canvas would be new while a question's `today` page is a screen of
another canvas is refused, by `--check` and by `snap.mjs --explore` before it writes anything, naming that canvas: the map
moves to that canvas's slug and the round adds the exploration beside its screens.

```json
{
  "canvas": "tasks",
  "title": "Tasks",
  "note": "Where a new task is started from, and what it shows while it saves.",
  "round": 1,
  "questions": [
    {
      "id": "start",
      "surface": "The Tasks Page",
      "title": "Where Does a Task Start?",
      "note": "Today the page has no way to start a task",
      "asked": "show me a few ways to start a task from the tasks page itself",
      "cases": [],
      "options": 3,
      "plan": [
        {
          "answers": "A New Task button in the page header opens the form in a side sheet",
          "differs": "The only option that leaves the list untouched and starts a task from the header; the others start it inside the list or in a bar under it, so this one is judged on how far the button sits from the rows",
          "screen": [
            { "part": "Page header", "does": "the title Tasks, the count of open tasks under it, and a primary New Task button at the right that opens the sheet" },
            { "part": "Filter tabs", "does": "All, Open and Done as today, each with its count, unchanged" },
            { "part": "Task list", "does": "one row per task with its checkbox, name, due date and owner; a press on a row opens the task" },
            { "part": "Side sheet", "does": "slides in from the right over the dimmed list with name, due date and owner, Save and Cancel at its foot" }
          ],
          "states": {
            "default": "the button above a full list, the sheet closed, the list scrolling under a fixed header",
            "saving": "the sheet stays open, Save shows the product's spinner and the new row appears at the top once saved",
            "over-limit": "the button stays, and a press opens the product's plan notice in the sheet instead of the form"
          },
          "edges": ["a task name too long for its row wraps to two lines and is cut in the sheet's title"],
          "reuse": [{ "what": "The primary button", "file": "components/ui/button.tsx" }, { "what": "The task form", "file": "components/tasks/task-form.tsx" }],
          "references": [
            { "ref": "listly-inbox.png", "of": "Listly, the inbox", "takes": "one primary add button at the header's right end, and a sheet over the list instead of a new page" }
          ],
          "look": { "case": "product look", "font": "Inter, the product's own", "icons": "Lucide, the product's set", "illustrations": "none: the list shows words and icons only" }
        },
        { "answers": "An empty row at the top of the list takes the task's name in place", "differs": "…", "screen": [], "states": {}, "reuse": [], "references": [], "look": {} },
        { "answers": "A floating bar under the list holds the form while the list stays in view", "differs": "…", "screen": [], "states": {}, "reuse": [], "references": [], "look": {} }
      ],
      "viewport": { "w": 1200, "h": 520 },
      "today": { "route": "/tasks", "steps": [], "within": ["Tasks", "Status"] },
      "slot": "app/tasks/page.tsx:18",
      "context": [
        { "id": "task-saved", "label": "Task Saved", "route": "/tasks/42", "expect": ["Task saved"] }
      ],
      "reuse": [{ "what": "The task form", "file": "components/tasks/task-form.tsx" }],
      "states": [
        { "id": "default", "label": "Tasks Listed", "source": "app/tasks/page.tsx:12" },
        { "id": "saving", "label": "Task Being Saved", "source": "lib/tasks.ts:40", "animated": true },
        { "id": "over-limit", "label": "Plan Limit Reached", "new": true }
      ]
    }
  ]
}
```

- **One question per section.** Each screen the reviewer wants options for is its own question. `surface` heads the
  section and names the part of the screen; two questions with one `surface` are refused.
- **`verdictsFrom`** (on the map, optional) is `{ "project": "<root>", "canvas": "<slug>" }` when the options are photographed
  on a canvas of another project: `--next-round` and `--done` read the reviewer's likes and dislikes there, and never write it.
- **`asked`** is what the reviewer asked for this section, in plain words that leave nothing out: what every option has to
  answer. Their exact words stay in the chat, never in the project's files. Read literally: a section asked for is a section.
- **`cases`** lists every case the reviewer named for this section, in the request and the discussion before it (re-read,
  never from memory): `[{ "case": "<plain words>", "states": ["<state id>", ...] }]`, or `[]` when they named none. Each case
  points at the states (or `context` ids) that show it; a case with no state, pointing at one the map does not list, or
  pointing at a state this round does not draw (any but the first while the section has several options and no
  `"allStates": true`), refuses the map.
- **`references`** (optional) lists what the reviewer pointed at, as files or links, opened before anything is drawn; each
  `plan` entry then names the one it draws from (`from`).
- **`literal: true`** only when the reviewer asks for a reference copied as it is; otherwise only layout, structure and feel
  are taken from references.
- **`options`** is how many options the section gets: the reviewer's number when they named one, else three different
  directions in a first round. **`plan`** has one entry per option, in the option files' number order: `answers`, one
  sentence on how the option answers `asked`, and the option's requirement plan (below; the example's second and third
  entries are shortened, and each carries the same six parts in full).
- **`today`** is the same surface in the original app (`{ route, app?, steps?, network?, within?, animated?, loading?, fullPage?, relaunchAfter? }`), or `null` when
  the original product has nothing like it. `within` crops to the words of that surface (`scopeWords`). `network` takes a screen's
  rules (checked the same way, merged with the canvas's per operation) and goes on every frame of the question that opens the real
  screen: its today frame and its options drawn inside it. Each rule is a claim on each of those frames, so a rule some frame never
  triggers fails that frame.
- **`today.app`** names an app of `settings.json` `apps` when the original surface lives in another app, such as the product a
  redesign replaces, served from its own folder on its own port (`"apps": { "original": "http://localhost:3101" }`, then
  `"today": { "app": "original", "route": "/trips" }`). The today frame is photographed and opened on that app. The options are built
  in this project; when a canvas of that app's project already shows the page, the exploration is declared on that canvas and
  this map names it in `verdictsFrom` (SKILL.md, "Options built in another app"), and a new canvas here is refused by `--check`
  and `snap.mjs --explore`. Options cannot be drawn inside another app's screen, so the question is `standalone: true` and takes no `slot`. The
  map check refuses a name `apps` does not list. In a phone project the other app is a phone app of `apps` (with its
  `simulator` block, above), and the map check names that form when it is missing.
- **`slot`** is required with a `today`: `"<file>:<line>"`, the element of the original screen the options redesign. Each option
  is drawn there, inside the real screen with its data, through two lines marked `design-canvas:local` around that element
  in the app's file (`<CanvasSlot name="<slug>/<question>" props={{ ... }}>` and `</CanvasSlot>`, from
  `design-canvas/project/canvas-slot.tsx`, imported on a third marked line); the element's own line stays untouched, and no
  commit carries the three. Put them in first, then name `slot` by the line the element sits on after them. The original's
  steps reach the screen for every option, without their `waitText` steps. A state in which the option draws nothing in the
  slot says `"nothing": true`.
- **`at`** goes beside `slot` in an app with no component at that element (a plain HTML app): `"at": "css=<selector>"` names
  the element the option takes the place of, on the running page; `slot` stays the source line, for people and for knowing
  when the frame is stale. The selector must match exactly one element on the today frame and none on any frame the steps
  pass through before it (a frame of the same surface with more pressed may show it once), because a loose one puts the option on every page that has a matching element.
- **`kind`** (optional, on the map): `"new design"` or `"restructure"`, only from the reviewer's words; left out, the product's
  design system decides, and `--check` prints which as its `directions:` line.
- **`standalone: true`** only when the reviewer asks for the options on a page of their own; it wins over `slot`. A phone
  app's screen takes a `slot` as a web page does (`CanvasSlot` in the screen's file), so it needs `standalone` only on that ask.
- **`compare: true`** only when the reviewer asks for before and after: the original surface becomes a frame of a hidden
  reference flow, and every option carries the switch to it. Without it, the original design is not photographed and nothing
  waits on it.
- **`context`** lists the real screens shown around the options for the whole flow: `{ id, label, route, expect, steps?,
  after?, repeats?, animated? }`. `animated: true` marks a screen that never settles (a live camera, a clock on screen): one
  picture is kept, and on a device its Open is proved by its claims and state, its picture left out. Each is the running app at its route, unchanged, in the section with no number and no verdicts, before the
  options (`after: "start"`) or after them (the default). `expect` is required: it proves the frame is that screen and not a
  redirect. The id `today` is taken. A context screen that is already a frame of the canvas says `"repeats": "<that
  frame>"`; the map check refuses it otherwise.
- **`inside`** names the page the options sit in when the original app does not have it (`today: null`). It is drawn once in
  `<question>/inside.tsx`, checked like an option, and imported by each option; it is refused where `slot` puts the real
  screen around the options.
- **`reuse`** lists what exists and stays as it is, `[{ "what", "file" }]` (each file checked to exist), or `[]`.
- **`variationsOf`** (`"<question>/<option>"`) only when the reviewer asks for other ways to do an option they have already
  seen (an open note of theirs on it, or a like taken with `--asked-for-more`): its options may then keep that option's
  frame. The round refuses it otherwise.
- **`states`**: every state each option shows, for every kind of user, traced to the code that produces it (`source`,
  checked to exist) or marked `new`. A first round draws each option in its first state; every state is drawn once the
  section is refined to one option (`options: 1`) or when the reviewer asks for all of them (`allStates: true`). A section
  draws at most 8 states of an option, so more come in `group`s, a section each. `animated`, `loading`, `fullPage` and
  `relaunchAfter` work as on a screen. An option frame is photographed like the screen it redesigns: today's `fullPage`
  carries to every state; a state that stays one screen says `"fullPage": false`.
- **`notes: true`** only when the reviewer asks for pros and cons beside each option.
- **`viewport`** is the size of the surface the question is about. Every frame of the question takes it: its options, its
  context screens and its today frame, so two questions of different sizes never share one today frame.
- **`device`** (`"tablet"` or `"phone"`) files the question under that device's tab; a question with none is a desktop
  question. Every frame it makes carries the device: its options and their states, its context screens and its today frame,
  which is a frame of its own apart from a desktop question's on the same route. With no `viewport`, the frames take the
  device's size as the project's canvases declare it (`devices` on a canvas, with `w` and `h`), else the explorer's (1024 by
  768 for a tablet, 390 by 844 for a phone). `devices` in design-canvas/settings.json says how a device is used (touch, phone
  only), never its size. A `viewport` that is a tablet's or a phone's size on a question naming no device would be filed under Desktop,
  so the map check refuses it with the fix (`"device": "phone"`); `"device": "desktop"` keeps a desktop surface of that size
  where it is. One question is one device: the same surface on two devices is two questions. In a React Native project every
  frame is a phone frame already, so `device` is left out there.
- **`fold`** (`"unfolded"` or `"folded"`, a phone app only) is how a foldable phone is held for every frame of the question.
  One page on both folds is two questions, the fold named in each `surface`, with the same option file names: each option's
  section shows both folds, one verdict, and every frame's name says its fold ("Capture, Unfolded"). A run photographs the
  fold the phone is in and keeps the other's pictures, ending `ROUND CAPTURED: Unfold the phone, then run again` (or "Fold");
  the next run, `--device` naming the phone held the other way, takes the rest. `--all` on one phone owes every frame of the
  other fold until that phone's run takes it again.

### Each option's requirement plan

An option is designed from a written plan, never improvised in code. Before the plans, collect references: what the reviewer
gave; with Mobbin's tools connected in the session, the same or nearest screens of similar products, searched screen by
screen (never pretty pictures from anywhere); with neither, ask the reviewer for reference pictures and plan nothing until
they arrive: an option is built only from reference pictures. Save each reference picture in `design-canvas/evidence/<slug>/`,
where other systems' screenshots are kept, so it can hang beside the options. Then write each option's plan into its `plan`
entry, the six parts each required:

- **`differs`**: what the option is and how it differs from the other options of the section.
- **`screen`**: the screen from top to bottom, `[{ "part", "does" }]`: every part and control, and what each shows and does.
- **`states`**: `{ "<state id>": "<how this option shows it>" }` for every state the question lists; `edges` (optional)
  lists the edge cases it covers.
- **`reuse`**: `[{ "what", "file" }]`, the product's own parts and files the option builds from.
- **`references`**: `[{ "ref", "of", "takes" }]`: `ref` is a kept reference (its file name in
  `design-canvas/evidence/<slug>/`, or one of the question's `references`), `of` which screen of which product it is, `takes`
  exactly what is taken from it. At least one per option; a plan with none is refused.
- **`look`**: `{ "case", "font", "icons", "illustrations", "color" }`, each named as its library or the product names it: a
  font ("Inter", "SF Pro"), an icon source ("Phosphor Fill", the product's set by its name), an illustration source or
  "none" and why. Never emoji, never icons or pictures drawn by the agent. `case` is `"new look"` when the exploration is
  about a new look (the option may take a reference's color world and mood, adapted to the product, never a brand's exact
  palette, logo or texts; `color` says which) or `"product look"` when it explores layout inside the product's existing
  look (the product's own colors; an option still brings no styles of its own). On a plain app's whole screen a direction
  that changes the structure is built as one of the product's looks (SKILL.md, "Where each option is drawn"), and the plan's
  `screen` describes that new structure, not today's layout restyled. A plan's look may name the product's own emoji or
  pictures as the product's.
- **`option`** (optional): the option file this plan is built as, without its extension, the same name in every page's plan
  of one look (`"1-ledger"`), so `--print` shows a look once with its pages before the files exist.

The reference rule holds in every plan: layout, structure and feel may be taken from a reference; content, texts and data
stay the product's own; a literal copy only when the reviewer says so (`literal: true`).

What the check counts, the same in `--check` and `snap.mjs --explore`, each refusal one line naming the option and the part:
every part present; `differs` at least 12 words; `screen` at least 3 parts, each `does` at least 6 words, no part named or
worded twice; `states` naming exactly the question's state ids, each at least 6 words; `edges` at least 5 words each;
`reuse` at least one file that exists in the project, outside `design-canvas/` and `node_modules/`; each reference kept,
with `of` and at least 6 words of `takes`, at least one per plan; `look`
with its `case`, a font and an icon source that name something (a word with a capital that is not a generic word such as
"System" or "Google Fonts"), an illustration source or "none" with its reason, `color` on a new look, and no emoji or
drawing of the agent's own in any of them; the whole plan at least 150 words, at least 30 percent of them distinct, with no
placeholder (lorem, TBD, TODO); and no two options of a section with the same `differs` or the same `screen` (variations of
one option, `variationsOf`, may share a screen).

The plan lives in the map, so it survives the loop: `--next-round` keeps the kept options' entries (refine each against the
reviewer's comments on it) and sets the others' plans aside beside their files (`plans.json`), `--restore` brings an option
back with its plan, `--remove` keeps the removed question's entry beside its files (`question.json`), and `--retire` sets the
whole map aside. A new take of a liked option starts from the liked option's plan.

A map whose options were built before plans were required (their frames are in the generated canvas or have pictures) keeps
its one-line entries: the check prints one note and lets them through. A new question, a first round, or a new option beside
the built ones needs its full plan.

An **option** is `<question>/<n>-<name>.tsx` in the map's folder, numbered in section order:

```tsx
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export const option = { label: "Start From the Header", note: "A button in the page header starts a task" };
export const states = {
  default: ({ tasks }) => <Card>…</Card>,
  saving: ({ tasks }) => <Card>…</Card>,
  "over-limit": ({ tasks }) => <Card>…</Card>,
};
```

On a question with a `slot`, each state takes the props the slot passes, and its frame is the original page, steps and all,
with `?explore=<slug>/<question>/<option>&state=<id>`. A question with `today: null` or `standalone: true` renders on the
option page instead, at `/design-canvas/explore/<slug>/<question>/<option>?state=<id>`. An option that is a whole page says
which page it stands for, `export const page = "/tasks"` (`true` takes the question's `today` address): its frames sit under
that address, so the app's shell and the page's layouts wrap it. The option draws only the page's content, never the shell.
The first state is the option (numbered, with its like and dislike); the rest sit `under` it.

`option-lint.mjs` (and the hook, on every edit of an option) refuses an import that would break the build, a component
imported from nowhere, a raw `button`, `input`, `select`, `textarea`, `dialog` or `table` (or an element given a control's
role or press handler) where the product has its own part, anything that redraws the screen on a slotted question, and a
state the map does not name. A `// design-canvas:bespoke <why>` comment keeps one raw control hand-drawn: the one written on
its own line or on the next line of code, in the same file, and never one drawn once per item of a list; it never excuses the
file. Whatever bespoke lines it has, an option is refused for a look of its own: a stylesheet or `<style>` of its own, an
inline style that positions or paints, a class the product's code never uses, a picture carried as data, or a stylesheet or
picture imported from its exploration folder. In every stack, an option is also refused for emoji drawn as interface and for
an icon or picture it draws itself (fixed SVG path data or polygon points, or a path built in code from fixed points); the
same emoji or path data the product's own code already has passes, and no bespoke line excuses either.

## Explorations declared by hand

Explorations captured before the question map keep an `explorations` entry in the declaration. Its screens are the same
`CanvasScreen` shape as everywhere else: real routes and real claims. How rounds are run is in SKILL.md.

```ts
explorations: [{
  id: "task-list-shape",
  surface: "The task list while a sync is running",   // the section heading: what the screen is
  title: "Where does the sync's progress live?",       // the question, drawn under it
  note: "What is at stake in the choice",
  round: 1,                                            // a counter, nothing more
  original: "tasks-syncing",                           // the original screen, only when it compares with the original design
  screens: [ /* options, their steps, and their notes and screenshots */ ],
}]
```

- **`original`** names the original screen, a frame of the permanent views or of a reference flow, only on an exploration that compares with the original design;
  each option's switch then shows the original's same state, and the preflight fails an `original` that is no screen of the canvas.
- **Real-code mode.** When the files `original` reaches make data calls or mutations, hold server actions or route
  handlers, read a store or check a permission, the exploration is in real-code mode and one `mode:` line says so. Every
  option then lists its file in `source` and draws over the original's hooks, handlers and data (an option file with data
  calls of its own is refused), and the chosen one is folded into the original's files. The parity check (`parity.mjs`)
  compares those files with the commit the exploration was first captured at and fails on any lost behavior: a condition
  or gate, a handler, a door, a field and its literal attributes, a translation key, a rendered component whose own file
  does something, a prop named for behavior. Layout is free. Logic that moved to another file gets an entry in
  `project/parity-exceptions.json` naming where it is now (`{ "exploration", "file", "kind", "unit", "movedTo":
  "<file>:<line>", "why" }`). A behavior the reviewer asked to remove is recorded only by `parity.mjs --canvas <slug>
  --exploration <id> --remove <file:line[#n]>`, and simple mode over real logic only by `--mode simple`; each entry is signed with this machine's key, and one
  written by hand is refused.
- **`surface` names the screen, not the exercise**; the question goes in `title`.
- **Options are numbered from their order in `screens`**, because a reviewer says "number three" out loud. A screen's
  `label` names the direction, and its `note` says what makes it different from its neighbors. A section of one option
  shows no number and no verdicts.
- **No edges.** Options are alternatives; only one of them will ever exist.
- **`pages: true`** marks a section that walks several pages of one area, a page per row. Its rows are not a choice, so
  they carry no number and no verdict.
- **Scaffolding that makes an option reachable** is marked `DELETE WITH: the <question> exploration`, and in an app file it
  is a local line too (`design-canvas:local`).

### An option that needs more than one screen: `under`

A direction whose point is a tab one click away has to show the tab shut and open, and a direction built on progressive
disclosure is a journey, sometimes 5 to 10 screens or more. Never squeeze a journey into one frame. A screen says which
option it belongs to with `under`, and the option's screens (itself, then everything under it, in declared order) are its
flow:

```ts
{ id: "x-wizard", label: "A guided setup", route: "…&explore=wizard" },
{ id: "x-wizard-2", label: "Choose the plan", route: "…&explore=wizard&step=2", under: "x-wizard" },
{ id: "x-wizard-3", label: "Confirm and finish", route: "…&explore=wizard&step=3", under: "x-wizard" },
```

One screen per option draws the options side by side in one row. Any option with steps turns the panel into stacked rows,
one per option, its screens left to right. Only the option's first frame is numbered and carries the like and dislike. A
step's `label` names the step, never repeats the option's name. `under` is one level deep; the preflight fails deeper.

When one round carries variations of several parents, order `screens` parent by parent and name the parent in each label
("Timeline: …"), so the panel reads as one row per parent.

### What sits beside a frame: notes and evidence

A panel can hold more than options. These are drawn beside the frame they are about, never numbered, never given verdicts,
never counted as options, and never deleted when a round changes. A proposed change to a design is an option of its own,
never a frame hung under another one; the preflight refuses a screen's retired `suggests` and `reference` fields
(`reference: true` on a flow is the original app, a different thing).

- **`marks`**: boxes on the frame around exactly what changed, in orange, as fractions of the frame (measured from the
  served page, never typed), a word or two each.
- **`sticky`**: a few words on a note beside the frame; `stickyOn` (an index into `marks`) joins it by a line to the box it is
  about. A reviewer's own words go on it in quotation marks, verbatim.
- **`evidence`**: other systems' real screenshots beside the frame, under its note, each `{ file, w, h, name, source?,
  caption?, marks? }`. The file lives in `design-canvas/evidence/<slug>/`, cropped to what matters; the tile shows the
  system's name and opens large with its source and caption.

Never a board of text, never free-floating arrows. A frame that should simply be kept or dropped gets a note, a mark and its
evidence; its picture is not redrawn.

## A set to compare, not a journey: `groupedOnly`

Some groups only answer the grouped view's question: one screen per provider, per locale, per plan. As a flow they would
show up in User Flows as a row of frames with no arrows, beside real journeys. So a flow can say it belongs to the grouped
view alone:

```ts
{ id: "locales", title: "Every language",
  note: "The welcome step once per locale, so the copy can be checked",
  groupedOnly: true, screens: [ /* … */ ], edges: [] }
```

A flow with no edges is drawn the same way even without the mark: a group of screens with no connections between them is
shown under Grouped Screens only, never in User Flows, and a canvas whose flows all lack edges shows the User Flows empty
state. Write `groupedOnly: true` anyway, to say it on purpose; the preflight prints a note for a flow of two or more screens
that has no edges and no mark.

## The flow graph

A flow is a directed graph, not a sequence. A screen can have several outgoing and incoming edges, and the edges that
matter most leave the happy path: a skip, a close, a list with nothing in it. The only way to say two screens are connected
is to name the move that connects them. In the flows view the frames carry no titles; it reads picture, then what the
person did, then picture.

**Edge labels.**

- An **action edge** says what the person did on the screen the arrow leaves, starting with a present-tense verb. Where the
  surface has a real button, the verb quotes it: `Presses Create account`.
- A **condition edge** says what was true, with no press behind it, and starts with `When`: `When no items exist`.
- **There is no `back`.** A Back button is something every developer expects; an edge earns its place by saying what the
  frames cannot. Two parallel edges to the same screen can be one.
- **A flow is connected by actions.** A chain joined only by `When …` conditions is a set of states, and states belong in
  Grouped Screens.

**Where the press is: `origin`.** An action edge names the control pressed, by its exact visible text
(`origin: "Mark as Done"`) or by `css=` and a selector. The capture measures it into a rectangle in the manifest, and a
spec that resolves to nothing or to more than one visible place fails like a missed claim, so the region cannot drift. A
rectangle outside the picture is refused too. In User Flows, a toggle beside the view tabs (shown when the view has a
measured origin, off by default) draws each region as a violet highlight and starts its edge from it. A press on a
highlight, on an arrow's line (a wide area around it, so a thin line is easy to hit) or on its label selects that press: the
two screens it joins and their arrow stay, its label fills with a deeper shade of the same violet, and the rest steps back. The same press
again, a click elsewhere or Escape clears it; another arrow switches to it. Arrows and labels are pressable with the
highlights off too, nothing is while a comment is being drawn, and a drag that starts on an arrow still pans. Labels take
keyboard focus (named "Highlight" and the label), and Enter or Space selects.

**Every action edge from a live frame carries `origin`**, so the highlight covers every press. Text that appears twice,
a row without words or an icon repeated in the picture is named by `css=` and a selector; a control shown only on hover
is named from the frame that shows it. `noOrigin: "<one short reason>"` is accepted only when the edge leaves an
explanation frame or a frozen one. A condition edge carries neither, and an origin on one is refused. The explorer's own
arrows (`generated/<slug>.json`) are taken as it wrote them: it leaves the origin off only where the frame's picture does not
show the control (below a sheet's fold), and such an arrow starts at the frame. Changed by hand, it is held to this rule.

**An origin is measured by the capture of the frame the edge starts from.** So a new or changed edge means recapturing
that frame too, not only the one it leads to: `--only` names both.

## Every state of the area

A canvas holds the whole area it covers: every screen, every state, every edge case, interaction and error, not the common
screens a person could click through themselves. The preflight's note "Reachable but not on the canvas" names the dialogs,
sheets, menus and addresses the declared screens' files reach that no frame shows.

"It cannot be reached" is not a reason to leave a state out. A state with no address gets steps or a pin; data that is
loading, empty or failed gets network rules; a device the capture browser lacks is simulated (the browser has a fake camera,
and a mock device can be made to fail); a tooltip gets a hover frame.

**One frame, one state.** Two frames of a journey with one picture fail the end-of-round check: one picture twice means a
step did nothing or a state was never reached, whatever the labels and claims say. Keep one, or reach the state each label
names. A frame shown again on purpose (a flow that comes back to a screen it left) names the frame it repeats with
`repeats: "<id>"`, and the pair passes. Options in one exploration section are judged by the look-alike rule instead. A loading, empty or failed frame the explorer made itself (its `dataState`) is not held to this: when its picture is its page's or another data state's, it is dropped with a note, as it is when its page does not show its words. One whose page shows no words of its own is still made with no claim (an empty one with no `expectMissing` either, which the empty-state rule allows for the explorer's own frames) and is proved by its picture against the page at rest.

## Pinning states

`project/states.ts` is the only file that may import the project's stores or data. It runs at module scope, not in an
effect, because a page that reads a store once into `useState` on mount, or memoizes a selector with an empty dependency
list, will otherwise render the default while the frame claims a special case.

Write down the facts the pinning relies on, each checked in the code: which stores persist and have to be skipped or
overridden, which are plain in-memory stores, and which data comes from a module-level array that needs a dev-only setter.

Every app-code reader of a canvas param goes through `canvasPinsAllowed()` (dev, or `NEXT_PUBLIC_CANVAS_PINS=1` on a
build), never the env variable directly. Code that must render differently only for the photograph is gated on
`canvasCapturing()`, never on the pin, because Open carries the same URL (trap 22).
