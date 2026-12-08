/**
 * design-canvas core: the declaration and comment types. Generic on purpose.
 *
 * Nothing under `design-canvas/core/` may import from the app's own folders (its state, its data layer) or any app
 * component. The canvas is a viewer: it renders real routes and knows nothing about what they contain. Everything
 * project-specific lives in `design-canvas/project/`.
 *
 * A project holds only its data in `design-canvas/` (the screen list, pictures and comments); the canvas runs from the skill
 * (`tool/serve.mjs`). The declaration below is plain data an agent can produce by reading a repo's routes.
 */


/** The query key a screen's pinned state travels on. The core only appends it; what it means is the
 *  project adapter's business, and a project with no adapter simply never declares a state. */
export const CANVAS_STATE_PARAM = "canvas";

/**
 * Which device a screen is. The device is a level of navigation, not a property of one frame.
 *
 * It is an icon switch before the three tabs and sits above the views: it filters the flows, the groups, the
 * explorations and therefore the comments, because a comment is left on a screen and a screen belongs to one device.
 * The review mechanism is the same on every device, which is why this is a switch and not a second canvas.
 *
 * The switch offers every device from the start; one the canvas has no screens for opens on what to ask for.
 */
export type CanvasDevice = "desktop" | "tablet" | "phone";

/** Every device, in the order the switch, the twin jumps and the explorer list them. */
export const CANVAS_DEVICES: readonly CanvasDevice[] = ["desktop", "tablet", "phone"];

/** The device a screen belongs to when it does not say. */
export const DEFAULT_DEVICE: CanvasDevice = "desktop";

/**
 * A tablet's size when the declaration names none in `devices`: an iPad held landscape. A screen that shows the other
 * orientation gives its own `viewport` (768 by 1024).
 */
export const TABLET_VIEWPORT: CanvasViewport = { w: 1024, h: 768 };

/** A box on a picture, as fractions of it (0 to 1), so it survives any size the picture is drawn at. */
export type CanvasBox = { x: number; y: number; w: number; h: number };

/**
 * One real screenshot of another system, backing the frame it hangs beside. See `CanvasScreen.evidence`.
 *
 * The file lives in `design-canvas/evidence/<slug>/`, beside the shots, and is served by the shots route; it is cropped
 * to what matters before it lands there, so the tile on the canvas is readable at a glance.
 */
export type CanvasEvidence = {
  /** The file name inside `design-canvas/evidence/<slug>/`. A name, never a path. */
  file: string;
  /** Its pixel size, so the canvas can lay the tiles out before any of them has loaded. */
  w: number;
  h: number;
  /** Who it is: the system, e.g. "Acme". The one word drawn on the tile. */
  name: string;
  /** Exactly where it comes from (a manual page, a video and its time). Shown only once it is opened large. */
  source?: string;
  /** What it shows, in a sentence. Shown only once it is opened large, so the canvas itself stays pictures. */
  caption?: string;
  /** The part that matters, outlined on the picture. */
  marks?: CanvasBox[];
};

/**
 * One reference picture an exploration option was built from: another product's screen, drawn above the option's frame at its
 * true size so the two compare at a glance. Written by the round from the question map's plan; never commented on, never opened.
 */
export type CanvasReference = {
  /** Its path inside `design-canvas/evidence/<slug>/`, as the plan names it ("references/<page>/<name>.webp"). */
  file: string;
  /** Its pixel size, so the canvas lays it out before it has loaded. */
  w: number;
  h: number;
  /** Which screen of which product, in plain words: the line drawn above it. */
  of: string;
};

/** One screen: a real route, and what it is. Adding a screen to the canvas is one entry. */
export type CanvasScreen = {
  /** Stable id, recorded on every comment. Renaming it orphans that screen's comments. */
  id: string;
  /** What it is called, above the tile. */
  label: string;
  /** One line saying what it is. Not a description of the layout: what it is for. */
  note: string;
  /**
   * The real route, including any query the app itself already understands (`?preview=1`).
   *
   * Required on every real screen. Only an explanation frame (`explain` set) may omit it: there is nothing to open or
   * photograph, and a placeholder route would break the rule that no two screens share an address. The preflight fails a
   * screen that has neither `route` nor `explain`.
   */
  route?: string;
  /**
   * A named state applied to the running app inside this frame, as `?canvas=<state>`. Optional: a screen with no state
   * renders the route exactly as it comes, which is all a project without an adapter can do, and is a complete canvas
   * on its own.
   */
  state?: string;
  /** Groups this screen in the by-kind view, where flow order is dropped. */
  kind?: string;
  /**
   * This screen's `kind` stands alone on purpose: a section of one with no existing section it could join (say, the only
   * organization settings screen). The generators (`explore.mjs`, `page-canvases.mjs`) still write it on a section of one,
   * and a declaration that has it still reads, but no check reads it now: no tool fails a section of one screen.
   */
  soloKind?: boolean;
  /**
   * This frame's place in its section of Grouped Screens, lower first: the surface at rest, then its variations, then messages
   * and errors. The explorer writes it from the order it organizes a section in; frames that share a section and leave it out
   * keep the order they are declared in (`stateOrder` in graph-layout.ts).
   */
  stateRank?: number;
  /**
   * Drawn in the user flows only, and left out of the grouped screens.
   *
   * A journey has states a user rarely meets: nothing named yet, an organization that already has an avatar, the second
   * half of an error. They belong in the flow, where the reader follows a path and a branch is the point. They do not
   * belong in the grouped screens, where every frame is a peer of the others and a dozen near-identical edge cases side
   * by side stop being comparable: the main designs go in the grouped screens, the edge cases in the flows.
   *
   * The per-screen mirror of `groupedOnly` on a flow: one flow usually holds both the main path and its edge cases, so
   * the choice is made per screen.
   */
  flowOnly?: boolean;
  /**
   * An explanation frame: this node is a text panel in the user flows, not a picture of a screen.
   *
   * A flow does not end at this product's edge: a sign-in happens on an identity provider's page this repo does not own, a step
   * happens on a phone, a document arrives by email. A flow that silently skips those beats reads as a product that
   * skips a step. This field explains the step, in the words a reviewer needs to follow the arrow through it.
   *
   * The rules; the preflight refuses a declaration that breaks the first two:
   * - Flows only. It never appears in the grouped screens (so it takes no `kind`) and never in an exploration.
   * - Never captured. No route, no shot, no Open button, no claims: the capture skips it entirely.
   * - Never a mimic. It draws as a plain text panel (see `explainKind`) that cannot be mistaken for a product screen,
   *   because a faithful-looking stand-in for a page this product does not own is not allowed.
   * - Edges into and out of it follow the normal edge-label rules. It is a real node on the path.
   *
   * `label` is its title (the step's name); this field is the body. Set `explain` and omit `route`.
   */
  explain?: string;
  /**
   * Which kind of non-photographed step an explanation frame is. Each kind has its own chrome, so a reader can tell
   * them apart at a glance:
   *
   * - `"outside"` (the default): a third party's surface, such as an identity provider's sign-in page or an OS print dialog. Its design
   *   is not ours to draw or to change. A dark panel with a dashed border, footed "Outside this app".
   * - `"product"`: part of this product's flow, but not capturable from this repo: a page in another repository, a
   *   transactional email, the mobile app. The same dashed panel as `"outside"`, footed "In this product, not capturable
   *   from here".
   * - `"canvas:<slug>"`: a boundary node, where the step continues in another canvas of this same project. A white card
   *   with no border, and one "Open Canvas" button that goes to `/design-canvas/<slug>`. The flow names where the journey
   *   carries on, without duplicating the other canvas's screens or presenting the step as external.
   *
   * Only read when `explain` is set. An unknown value renders as `"outside"` rather than crashing.
   */
  explainKind?: string;
  /**
   * In an exploration: this frame is a later step of the option with that id. An option's screens (the option itself,
   * then everything `under` it, in declared order) are its flow.
   *
   * One frame is often not enough to judge an option: a direction whose point is a tab one click away has to show the
   * tab both shut and open, and an option built on progressive disclosure is a journey of screens, sometimes 5-10+.
   *
   * When every option is one screen, the panel is one horizontal row; when any option has steps, each option becomes a
   * row of its screens in step order, and the rows stack. Only the option's first frame is numbered and carries a
   * verdict, because a like or a dislike is about the option and not about one of its steps.
   *
   * Ignored outside the exploration view. A step frame is captured, commented on and claimed exactly like any other,
   * and its `label` should name the step ("Choose the reason", "the tab open"), not repeat the option's name.
   */
  under?: string;
  /**
   * In an exploration: a real screen of the app shown beside the options for the whole picture (the page a redesigned
   * flow lands on, the screen it starts from), never an option. Its row carries no number and no verdict buttons, and
   * it redesigns nothing, so it declares no `redesigns`.
   */
  context?: boolean;
  /**
   * In an exploration, written by the round: the option this frame draws, when the options each span several key screens
   * (the same option in two or more questions, one look across several pages). The Exploration tab then draws one section
   * per option holding its screens in question order, and only the section's first frame is numbered and carries the
   * verdict, so a like or a dislike judges the whole option. Absent on every other frame, which keeps one section per question.
   * `from` names the option a new take was made from (the option file's own `from`): the take is a second row in that
   * option's section, with its own number and verdict.
   */
  byOption?: { id: string; label: string; from?: string };
  /**
   * The real screens behind this frame: other systems' screenshots, drawn beside it (to its right, under its sticky
   * note), each named after the system it comes from and outlined on the part that matters; a press opens one large
   * with where it comes from. Allowed on any exploration frame, a demoed one included: evidence that a shown design is
   * right belongs beside it too. Never tinted, never commented on.
   */
  evidence?: CanvasEvidence[];
  /**
   * In an exploration, written by the round: the reference pictures this option frame was built from, drawn above it at their
   * true size, each named by product and screen. Pictures only: no comments, no Open, no verdicts.
   */
  references?: CanvasReference[];
  /**
   * A sticky note beside the frame: a few words, in neutral language, saying why. A note, not a paragraph, because a
   * text-heavy board does not get read; nothing caps its length, so keeping it short is the author's job. Drawn on the
   * Exploration tab only.
   */
  sticky?: string;
  /**
   * Highlights drawn on the frame: boxes around exactly what changed, each with a word or two. Positions are fractions
   * of the frame (0 to 1), so they survive a recapture at the same size.
   */
  marks?: (CanvasBox & { label?: string })[];
  /**
   * Which highlight the sticky note is about, as an index into `marks`: a line runs from the note to that box. Absent
   * when the note is about the frame as a whole.
   */
  stickyOn?: number;
  /**
   * Text that must be present in the settled frame: the oracle for "this tile shows what its label claims". Two labels
   * resolving to the same state is the failure this catches, and a miss is a build error rather than a note.
   *
   * A list declares several things that must all be there, so one tile proves everything it shows instead of a second
   * tile of the same frame existing only to carry the second claim.
   *
   * Searched in the tile's own document and in every same-origin frame inside it, because a tile is everything rendered
   * in it: a share menu can draw its preview in a frame of its own.
   */
  expect?: string | string[];
  /**
   * Text that must not be present, which is the only oracle an empty state has.
   *
   * It exists for tiles where every positive claim is also true of the screens beside them: an empty trip list and a
   * full one both show the page's title. What separates them is what the page does not say, and a capture with no way
   * to assert that can photograph the wrong state and pass. Same list rule as `expect`, and the same reach: the tile's
   * own document and every same-origin frame inside it.
   */
  expectMissing?: string | string[];
  /**
   * A selector that must resolve inside the tile, in its own document or a nested one. For a state whose whole
   * difference is a picture or an attribute, where no words can prove it: a filled cover has no text in it, and which
   * beat a first-run dialog is on is an attribute on the dialog.
   */
  expectSelector?: string;
  /**
   * Images on this screen never load because the app itself is broken there, and the canvas documents that bug rather
   * than hiding it. The capture normally refuses a shot with an image that has no natural size, because a headless page
   * that never scrolled photographs lazy screens with holes in them; this flag accepts the shot with its broken images
   * showing. It is a flag, not a count, because how many broken images sit in the viewport moves with scroll and row
   * heights. A flagged screen where every image loads fails: the bug is fixed, and this declaration is out of date.
   */
  brokenImages?: boolean | string[];
  /**
   * This page is genuinely this empty. The capture calls a shot under its blank-page byte floor a failure, because a
   * white screenshot usually means the page never arrived. A few real states are sparser than the floor (a public route
   * waiting for its ticket is one gray line on white), and this flag says the near-blank picture is the design. The
   * claims still have to pass, so a page that truly failed to arrive still fails.
   */
  sparse?: boolean;
  /**
   * This surface never settles, by design or by content: a pulsing loading skeleton, a table row whose video plays. The
   * capture normally demands two consecutive identical shots as proof the page is settled and not mid-load; on a
   * perpetually moving surface that proof cannot exist. This flag accepts a single shot as one instant of a moving
   * surface. The claims, the blank floor and the image checks still apply, so a page that failed to arrive still fails.
   */
  animated?: boolean;
  /**
   * This frame is a loading state: its placeholders (skeletons, spinners) are its picture, so the capture photographs them
   * instead of waiting for them to go. Every other frame waits for its placeholders first. A frame whose data rule holds a
   * request is a loading state already and needs no flag.
   */
  loading?: boolean;
  /**
   * The state lasts only a moment after the last step (a "Copied" check that turns back after a second or two). The capture,
   * the preflight's live pass and Open hold it the moment its claims show: the page's timers set before then never fire, so
   * the confirmation stays for the picture. Only a frame with steps may declare it.
   */
  fleeting?: boolean;
  /**
   * Simulator capture only (`capture-sim.mjs`): this frame leaves a screen open that every later link would land inside (a
   * full-screen modal's stack), so the app is started again after it.
   */
  relaunchAfter?: boolean;
  /**
   * Photograph the whole page, not one viewport.
   *
   * One viewport is the picture of every frame: a long list, a grid or a page behind a dialog photographed whole is a
   * printout nobody sees at this size. A frame whose design is the whole page (a long form, a landing page) asks for it
   * here. Even then a frame with a dialog, sheet, menu or popover open is one viewport, because that surface is the
   * subject. The whole page stops at 8000px.
   */
  fullPage?: boolean;
  /**
   * Words today's surface prints, when the frame shows more than that surface (a whole page around one panel): the capture
   * keeps only the controls and words of the smallest part of the page that holds all of them, so an option is compared
   * with that part and not with the page around it. `snap.mjs --explore` writes it from the question map's `today.within`.
   */
  scopeWords?: string[];
  /** Older declarations: one viewport is now every frame's picture, so this changes nothing. */
  oneViewport?: boolean;
  /**
   * Preserved history: this state no longer exists in the app, and the picture on file is the last true photograph of
   * it (a settings page before its account connected, an agreement before it was accepted). Any recapture would replace
   * it with today's page, so the capture skips a frozen screen in every mode (the default changed-only run, --all and --only) and says so,
   * the list of frames to recapture (`staleFrames` in tool/recapture.mjs) never names it, and the live Open-destination check skips it, because a frozen
   * frame's Open lands on today's page by definition. A frozen screen with no picture yet captures once, then freezes.
   */
  frozen?: boolean;
  /**
   * A field this frame is supposed to show focused, as a selector. Opt-in, and rare: the capture blurs every document
   * before the shutter, because an accidental focus ring misrepresents the resting design. A frame labeled "Typing
   * their address" has to show the field being typed in. The focus goes back after the freeze, with the caret at the
   * end of the value; the caret stays invisible so the two proof shots still match. It is asserted, so a selector that
   * stops matching fails the capture.
   */
  focus?: string;
  /**
   * Which device this screen is. Absent means desktop.
   *
   * The viewport comes with the device (see `CanvasDeclaration.devices`), so a phone or tablet screen does not need its
   * own `viewport`, and should not have one: that field is for a genuine one-off, such as a tablet screen held in the
   * other orientation (768 by 1024 where the canvas's tablet is 1024 by 768). A screen's label does not say "phone" or
   * "tablet": the switch above the tabs says which device is being reviewed, so a label names the surface exactly as its
   * desktop twin does.
   */
  device?: CanvasDevice;
  /**
   * On a foldable phone (the iPhone Duo), which way it is folded for this frame: "folded" is the outer screen, "unfolded" the
   * inner one. The device capture photographs a frame only while the phone is folded that way and keeps the other fold's
   * pictures, so a page's two folds are two frames, usually side by side in one section.
   */
  fold?: "folded" | "unfolded";
  /**
   * The same screen on another device, by id: the jump buttons under a frame follow it, as a shortcut beside Open
   * rather than a second navigation.
   *
   * Declared on either side, once. The canvas resolves it both ways, and through a shared twin, so a phone and a tablet
   * screen that both name the desktop one are each other's twins too, and a frame offers one jump per other device.
   * Absent is the ordinary case: the canvas then links the same page in the same state on each other device by itself
   * (`twinPlan`), and a screen with no such match on a device has no jump there. A declared twin always wins over a found one.
   */
  twin?: string;
  /**
   * The frame this one shows again on purpose, by id: a flow that comes back to a screen it left, drawn where the flow returns.
   *
   * The oracle fails two frames of a canvas that look the same, because each frame stands for one state. A deliberate repeat
   * names the frame it repeats, and the pair passes. Absent is the ordinary case.
   */
  repeats?: string;
  /**
   * Renders this one screen at a different viewport: a genuine one-off, such as a tablet screen held in the other
   * orientation. A phone or tablet screen takes its size from `device` instead.
   *
   * A real window size, never padding. The picture is one viewport tall unless the frame asks for `fullPage`, so never
   * use this to make a frame taller: a long page asks for `fullPage`.
   */
  viewport?: CanvasViewport;
  /**
   * The files this screen is built from, repo-relative: its route file first, then the component that owns the surface.
   * A picture cannot answer "where does this live", so an agent asked to change what is in the frame starts here
   * instead of hunting for it.
   *
   * One or two paths only: a long list goes stale silently, while two paths are checkable, and the preflight fails a
   * path that no longer exists.
   */
  source?: string[];
  /**
   * The original screen this frame redesigns, or `null`, recording that the original app has nothing like it.
   *
   * Every frame carries the switch to the original, on every tab (a real screen around an exploration's options excepted). A frame
   * that names an original flips, in place, to that screen: the picture becomes the original's shot at the frame's size, the
   * caption reads "Original: …" (where the view names its frames), Open lands on the original screen, and a second press brings
   * the redesign back. A frame that names none, or `null`, flips the same way to a frame-sized note in place of a picture: no
   * original version, and how to ask for one, since only the reviewer may know a screen existed before the changes.
   *
   * On an exploration that compares with the original design (one with an `original`), every frame declares it, and a frame that
   * does not is refused by the layout, the preflight and the oracle. On Grouped Screens and User Flows it names a frame of a
   * reference flow (the original app, often taken from a second app: `app` on CanvasFlow), and may be left out. The screen shown
   * has to be the same state as the frame (an empty trip list flips to the original empty trip list).
   *
   * An exploration frame names a screen the permanent views declare; a frame of the permanent views names a frame of a reference
   * flow, and the preflight fails an id that is neither. Every preflight lists the `null` frames. The capture remembers a link in
   * the manifest, and a frame that had one and then declares `null` or nothing is refused (`todaySwitchProblems` and
   * `plainTodayProblems` in tool/preflight-rules.mjs).
   */
  redesigns?: string | null;
  /**
   * The original this frame was linked to by mistake, given up on purpose: declared only beside `redesigns: null`, and equal to
   * the link the last capture remembered (or the one a successor would take over). The frame keeps its id, so its comments stay;
   * the capture then forgets the link.
   */
  dropsOriginal?: string;
  /**
   * The frame(s) the explorer reached (`generated/<slug>.json`) that this hand-written frame stands for, when it shows the same
   * state under its own id: the same address and the same number of presses. The check then counts that explored frame as
   * declared; a claim on another state, or on a frame the explorer did not reach, fails the check (`explorerProblems` in
   * tool/check-canvas.mjs).
   */
  explored?: string | string[];
  /**
   * The app this frame is photographed and opened on, by its name in `apps` of design-canvas/settings.json, when it is not the
   * project's own app (`appUrl`). Usually said once on a reference flow (`CanvasFlow.app`), which every screen in it takes.
   */
  app?: string;
  /**
   * A hand-written address for this frame's Open button, used in place of the one derived from its route, pin, steps or
   * network rules. Nothing proves it lands on the picture, so the preflight refuses it on every frame
   * (`handWrittenOpens` in tool/preflight-rules.mjs): Open comes from the route plus a pin, steps or network rules.
   */
  opens?: string;
  /**
   * A short list of things to do to the page before the shutter, so a state that only exists after a click needs no pin
   * and no seam in the app.
   *
   * A dialog opened by local state, a menu, a tab, a filled field: a person reaches all of it by pressing things, and
   * none of it by a URL. A `?canvas=<state>` pin for it would put a review-only flag in production code, which is pure
   * waste for old code photographed only to be compared with a redesign. Instead a screen says what a person would do,
   * in order:
   *
   *   steps: [
   *     { click: "Export" },                               // a control by its accessible name (role: button by default)
   *     { fill: "Guests", with: "12" },                    // a field by its label, placeholder or name
   *     { press: "Enter" },                                // a key
   *     { waitText: "Export Trips" },                      // until this text is on the open surface
   *     { closeWelcome: "Got it" },                        // a first-run dialog, only if it is showing
   *     { hover: "Add Photo" },                            // the pointer over a control, left there
   *     { scroll: "css=[data-testid=trip-tabs]" },         // a part of the page brought to the top of what scrolls
   *     { waitFor: "css=[data-testid=trip-list]" },        // until an element is showing (30 seconds, `seconds` up to 300)
   *   ]
   *
   * A target is a name or a selector: `click`, `fill`, `hover`, `scroll`, `waitFor` and `press.on` take the accessible
   * name or `css=<selector>` (Playwright's CSS, so `:has-text()` works), and `nth: -1` is the last match. A large app's
   * controls are mostly found by a test id, which an accessible name cannot reach.
   *
   * The capture and the oracle's Open pass run the same steps through one module (`tool/steps.mjs`), so the picture and
   * the page it claims to be of cannot disagree about what was pressed. An unknown step type throws, in the capture,
   * the oracle and the preflight alike, because a step that does nothing photographs the resting page while claiming a
   * dialog. A step that cannot be done (nothing there, two there, the text never came) is final for that run: the capture
   * names it and lists it apart as a stale declaration, keeping the previous picture. The one exception is a frame whose
   * same steps passed last time under the same declaration, which gets one second pass first.
   *
   * The Open button under the frame still lands on the route, because nothing in the app knows what was pressed, so a
   * step frame's `note` should say the presses. Steps belong to screens whose state is local to the page; a state the
   * app already reaches by URL stays a pin. A frame whose `opens` names a link that lands in the state says so itself.
   */
  steps?: CanvasStep[];
  /**
   * What the page's data does while the picture is taken: rules for the app's GraphQL requests, or for any fetch or XHR by
   * a part of its address (`{ hold: "/api/trips" }`, see `CanvasNetworkRule`), so a state that exists
   * only while data is late, refused or empty needs no seam in the app and no hand-driven shooter.
   *
   *   network: [
   *     { hold: "TripList" },                                  // never answered: the page stays in its loading state
   *     { fail: "TripPhotos" },                                // answered with a GraphQL error: the failed state, with its Retry
   *     { answer: "TripPhotos", data: { tripPhotos: { items: [], total: 0 } } },   // an empty list, said by the capture
   *     { answer: "TripArchive", data: null, errors: [{ message: "refused" }] },   // a save the server refused
   *   ]
   *
   * An operation is named the way the app sends it (the request's `operationName`, or the name after `query` or
   * `mutation` in its document), exact and case sensitive. The rules go on the frame's own page, never on the browser,
   * so one frame's held request cannot reach another frame and the capture's second pass starts clean. A rule the page
   * never triggers fails the frame, because a hold that matches nothing would photograph live data under a Loading
   * label with nothing else saying so. A canvas-wide list (`CanvasDeclaration.network`) applies to every frame and
   * proves nothing; a screen's rule for the same operation replaces it.
   *
   * The capture, the oracle's Open pass and the preflight's live pass run the same rules through one module
   * (`tool/network.mjs`), so a loading frame's claims are re-proved on a page that is loading. Rules are part of a
   * picture's identity: a loading, an empty and a failed list share their route and are three pictures. The Open button
   * lands on the route (or on `opens`), where the real data answers, so its hover text says that the picture holds
   * back, fails or answers some of the data. `writes` belongs to the canvas and is refused here.
   */
  network?: CanvasScreenNetworkRule[];
  /**
   * Browser storage planted before the app's own scripts run, for an app that keeps its state there (a budget in
   * localStorage, an open tab in sessionStorage): `{ local: { "app.v1": "{...}" }, session: { tab: "history" } }`. A value too
   * long to write here is `{ file: "design-canvas/project/seeds/<name>.json" }`, a path inside the project read as the value.
   * The project's settings may hold storage for every frame (`storage` in settings.json); a screen's own key replaces it.
   * `null` plants nothing, the project's storage included: the app's first run, on a canvas whose other frames share a seed.
   */
  storage?: CanvasStorage | null;
  /**
   * The time the page believes it is while the picture is taken, as an ISO date or time (`"2026-10-31T09:41:00"`), so a page
   * that shows dates draws the same picture on any day. The project's settings may set one for every frame (`clock`); a
   * screen's own replaces it.
   */
  clock?: string;
  /**
   * Variants of one component, declared once: a list of names (`["chips", "tabs", "menu"]`) or a count (`4`, meaning 1
   * to 4). The declaration expands, in place, into one real screen per variant, each the same `route` with
   * `?variant=<name>` added (the component's own route reads the parameter, which is the only work the app owes), with
   * the id `<id>-<name>` and the label `<label> <Name>`. Everything else is inherited, so each variant is captured,
   * stamped, claimed, commented on and opened like any screen, and the frames sit together in the group the declaration
   * was in: an exploration's panel, a flow, a section. See `core/variants.ts` for the rules, and what it refuses.
   *
   * `{variant}` inside `expect`, `expectMissing` and `expectSelector` becomes each frame's own variant name, so one
   * declaration proves every frame shows its variant. A variants screen draws no arrows (alternatives are not steps):
   * an edge names one frame, `<id>-<name>`, or none.
   */
  variants?: string[] | number;
  /** Set by the expansion, never declared: the id of the variants screen this frame came from. */
  variantOf?: string;
  /** Set by the expansion, never declared: this frame's variant name, the value `?variant=` carries. */
  variant?: string;
};

/**
 * One thing done to the page before the shutter. Exactly one of the keys below; an object with none of them, or with a
 * key this type does not name, is refused with its position in the list. See `CanvasScreen.steps`.
 */
export type CanvasStep =
  | {
      /** The control's accessible name, exact, or `css=<selector>`. A link, tab, menu item, checkbox or radio is found too unless `role` narrows it. */
      click: string;
      /** The ARIA role to look for. Absent means any of button, link, tab, menuitem, option, checkbox, radio, switch. Not with `css=`. */
      role?: string;
      /** A CSS selector to look inside, e.g. `[role=dialog]`. */
      within?: string;
      /** Which match when several controls share the name, counted from 0, or -1 for the last. Absent, several matches is an error. */
      nth?: number;
    }
  | {
      /** The field, by its label, placeholder or accessible name. */
      fill: string;
      /** What to put in it. */
      with: string;
      role?: string;
      within?: string;
    }
  | {
      /** A key, in Playwright's names: "Enter", "Escape", "Tab", "ArrowDown". */
      press: string;
      /** A field to focus first, by the same names `fill` takes. */
      on?: string;
    }
  | {
      /** Text that must be on the open surface (the dialog stack, else the page) before the next step. */
      waitText: string;
    }
  | {
      /**
       * A first-run or promo dialog: `true` performs the click steps in `design-canvas/dismiss.json`, a string names
       * the button to press. Either way it is skipped without a word when nothing is showing, because a welcome
       * dialog is a condition of the browser's storage and not of the design.
       */
      closeWelcome: true | string;
    }
  | {
      /** The control the pointer goes over and stays on, by accessible name or `css=<selector>`: a hover state, a tooltip's trigger. */
      hover: string;
      role?: string;
      within?: string;
      nth?: number;
    }
  | {
      /** What to bring to the top of whatever scrolls around it, by accessible name or `css=<selector>`. */
      scroll: string;
      /** The target is the scroller: set it to this many pixels from its own top instead. */
      to?: number;
      role?: string;
      within?: string;
      nth?: number;
    }
  | {
      /** An element that must be showing before the next step, by accessible name or `css=<selector>`. */
      waitFor: string;
      /** How long to wait for it, a whole number up to 300. Absent means 30. A dev server's first compile may need more. */
      seconds?: number;
      role?: string;
      within?: string;
    };

/**
 * A screen's steps in words, for the hover text of its Open button: the button lands on the route, because nothing in
 * the app knows what was pressed, so a frame whose state is reached by pressing says how. No full stop, like every hint
 * here.
 */
export function stepsInWords(steps: CanvasStep[] | undefined): string {
  return (steps ?? [])
    .map((step) => {
      if ("click" in step) return `press ${step.click}`;
      if ("fill" in step) return `type "${step.with}" in ${step.fill}`;
      if ("press" in step) return `press ${step.press}${step.on ? ` in ${step.on}` : ""}`;
      if ("waitText" in step) return `wait for "${step.waitText}"`;
      if ("hover" in step) return `point at ${step.hover}`;
      if ("scroll" in step) return `scroll to ${step.scroll}`;
      if ("waitFor" in step) return `wait for ${step.waitFor}`;
      return step.closeWelcome === true ? "close the welcome dialog" : `close ${step.closeWelcome} if it shows`;
    })
    .join(", then ");
}

/**
 * One rule of `network`: what the capture does to one of the page's data requests. A rule names a GraphQL operation, or,
 * with a `/` in it, a part of a request's address, which matches any fetch or XHR (a REST call). Exactly one of the keys
 * `hold`, `fail`, `answer` or `writes`; an object with none of them, or with a key it does not take, is refused with its
 * position in the list. See `CanvasScreen.network`, and `tool/network.mjs` for how a request is matched.
 */
export type CanvasNetworkRule =
  | {
      /** The operation or address to hold back forever: the page stays in its loading state. */
      hold: string;
    }
  | {
      /** The operation to answer with a GraphQL error, or the address to answer with a 500: the page shows its failed state. */
      fail: string;
      /** The error text the app may print. Absent, a neutral sentence of the capture's own. */
      message?: string;
    }
  | {
      /** The operation or address to answer with the capture's own response, a read or a write: an empty list, a record, a refusal. */
      answer: string;
      /** What the server returns under `data` (for an address, the whole JSON body), or `null`. Needs this or `errors`. */
      data?: unknown;
      /** GraphQL only: the `errors` of the response, a refusal as the server words it: `[{ message: "refused", extensions: { code: 403 } }]`. */
      errors?: Array<Record<string, unknown>>;
    }
  | {
      /**
       * Canvas level only (`CanvasDeclaration.network`), declared at most once. `"abort"` is the default, so it may be left
       * out: every write no screen rule handles is aborted before it leaves the browser, and every aborted save is logged,
       * so a capture cannot change the account it is photographing. `"allow"` lets saves reach the server, which is
       * dangerous: only for an app whose data is a throwaway sandbox nobody else uses.
       */
      writes: "abort" | "allow";
    };

/** The rules a screen may carry: everything but `writes`, which belongs to the canvas. */
export type CanvasScreenNetworkRule = Exclude<CanvasNetworkRule, { writes: unknown }>;

/** One stored value: the text itself, or a file inside the project whose contents are the text. */
export type CanvasStoredValue = string | { file: string };

/** Browser storage planted on a frame (`CanvasScreen.storage`), by area and key. */
export type CanvasStorage = {
  local?: Record<string, CanvasStoredValue>;
  session?: Record<string, CanvasStoredValue>;
};

/** What the Open button's hover text says about a frame whose data the capture holds, fails or answers. No full stop, like every hint here. */
export const NETWORK_HINT = "The picture holds back, fails or answers some of the page's data";

/**
 * The address a screen is captured at: its route, plus the state flag when it pins one.
 *
 * Null for an explanation frame, which has no route on purpose, so a missing route never composes into a url
 * ending in `undefined`.
 */
export function screenUrl(
  route: string | undefined,
  state?: string,
): string | null {
  if (!route) return null;
  if (!state) return route;
  const separator = route.includes("?") ? "&" : "?";
  return `${route}${separator}${CANVAS_STATE_PARAM}=${encodeURIComponent(state)}`;
}

/**
 * Where a frame's Open button goes: the declared `opens`, else the address the picture was taken at, else the address the
 * capture would use. The last one carries the pinned state, so a frame not captured yet still opens on its state.
 */
export function openAddress(
  screen: Pick<CanvasScreen, "opens" | "route" | "state">,
  address?: string,
): string | undefined {
  /* A pinned state is where Open lands, even when the picture was taken by pressing steps on the plain route. */
  return screen.opens ?? (screen.state ? screenUrl(screen.route, screen.state) : null) ?? address ?? screenUrl(screen.route, screen.state) ?? undefined;
}

/**
 * The app's own address, for the Open button. The canvas runs beside the app on its own port, so a route on its own would open
 * the canvas's server, not the app: the viewer sets this once from `appUrl` (design-canvas/settings.json) before it draws.
 * Empty inside the app itself, where a route is already the app's.
 */
let appBase = "";

export function setAppBase(url: string | null | undefined): void {
  appBase = typeof url === "string" ? url.replace(/\/+$/, "") : "";
}

/**
 * The other apps frames are taken from (`apps` in design-canvas/settings.json), by name: each one's own address, and the canvas
 * server's door to it (a port of its own that passes that app through and replays a frame's steps and data rules there, as the
 * canvas server's own address does for the project's app), null while there is none. The viewer sets it from the page's data.
 */
let otherApps: Record<string, { url: string; door: string | null }> = {};

export function setApps(apps: Record<string, { url: string; door?: string | null }> | null | undefined): void {
  otherApps = {};
  for (const [name, one] of Object.entries(apps ?? {}))
    if (one && typeof one.url === "string") otherApps[name] = { url: one.url.replace(/\/+$/, ""), door: typeof one.door === "string" ? one.door.replace(/\/+$/, "") : null };
}

/** How a hint names the app a frame is taken from: "the original app", or the app by its name. */
export const appWords = (app: string) => `the ${app} app`;

/**
 * The app through the canvas server: the server's viewer turns this on, because that server passes the app through on its own
 * address and opens a frame there as the capture's browser had it: the saved session, the frame's steps and data rules, and the
 * camera of a page that films (tool/server/proxy.mjs). Off inside the app, where nothing replays.
 */
let openThrough = false;
export const OPEN_PARAM = "design-canvas-open";

export function setOpenThrough(on: boolean): void {
  openThrough = on;
}

/**
 * The cookie an Open press leaves for the canvas server (`PRESS_COOKIE` in tool/server/open-progress.mjs): the frame it opens, for
 * a few seconds. A browser that sends no `Sec-Fetch-User` on a link's new tab (Safari) is told apart from a typed address by it,
 * so the press still gets the progress page. Cookies are kept per host, not per port, so a door on another port reads it too.
 */
export const PRESS_COOKIE = "design-canvas-press";
const PRESS_SECONDS = 10;

/** Marks a press on an Open link that goes through the canvas server; any other link is left alone. */
export function markOpenPress(href: string): void {
  if (typeof document === "undefined") return;
  let frame: string | null = null;
  try {
    frame = new URL(href, window.location.href).searchParams.get(OPEN_PARAM);
  } catch {
    return;
  }
  if (!frame) return;
  document.cookie = `${PRESS_COOKIE}=${encodeURIComponent(frame)}; Path=/; Max-Age=${PRESS_SECONDS}; SameSite=Strict`;
}

/** The canvas this page shows, from `/design-canvas/<slug>`. */
const canvasOfPage = (): string | null => {
  if (typeof window === "undefined") return null;
  return /^\/design-canvas\/([^/]+)\/?$/.exec(window.location.pathname)?.[1] ?? null;
};

/**
 * Where a frame opens through the canvas server: every frame of the app, on its `opens` path or its route (a pinned one with its
 * pin), so the page is signed in with the capture's saved session and gets the frame's replay. Null when the frame opens directly:
 * an `opens` on another address, or no server to pass it through.
 */
export function replayedOpen(
  screen: Pick<CanvasScreen, "id" | "opens" | "route" | "state"> & Partial<Pick<CanvasScreen, "app">>,
): string | null {
  const slug = canvasOfPage();
  const where = screen.opens ?? screenUrl(screen.route, screen.state);
  if (!openThrough || !slug || !where || /^[a-z][a-z\d+.-]*:/i.test(where) || where.startsWith("//")) return null;
  /* A frame of another app goes through the canvas server's door to that app; without a door it opens that app directly. */
  const door = screen.app ? otherApps[screen.app]?.door : "";
  if (door === undefined || door === null) return null;
  /* The parameter goes before a hash route's `#/...`: the server reads only the query, and the hash stays the app's address. */
  const at = where.indexOf("#");
  const [address, hash] = at === -1 ? [where, ""] : [where.slice(0, at), where.slice(at)];
  const separator = address.includes("?") ? "&" : "?";
  return `${door}${address.startsWith("/") ? "" : "/"}${address}${separator}${OPEN_PARAM}=${encodeURIComponent(`${slug}~${screen.id}`)}${hash}`;
}

/** Where the Open button's link goes: `openAddress`, on the app's own address when it is a route. */
export function openHref(
  screen: Pick<CanvasScreen, "opens" | "route" | "state"> & Partial<Pick<CanvasScreen, "id" | "steps" | "network" | "app">>,
  address?: string,
): string | undefined {
  const replayed = screen.id ? replayedOpen(screen as Pick<CanvasScreen, "id" | "opens" | "route" | "state" | "app">) : null;
  if (replayed) return replayed;
  const where = openAddress(screen, address);
  /* A frame of another app opens on that app's own address, and on no address while the page does not know it. */
  const own = screen.app ? otherApps[screen.app]?.url : appBase;
  if (screen.app && !own) return undefined;
  if (!where || !own || /^[a-z][a-z\d+.-]*:/i.test(where) || where.startsWith("//")) return where;
  return `${own}${where.startsWith("/") ? "" : "/"}${where}`;
}

/**
 * The hover text of a frame's Open button, as one pure function so the viewer and its test read the same words.
 *
 * It says where the button goes, and then what the reviewer would not otherwise know. Where the frame declares `opens`,
 * the link already lands in the state the picture shows (the app replays the presses itself), so the steps are left
 * out. Without `opens` the button lands on the route and the steps are how to get to the state. A frame whose data is
 * held, failed or answered by the capture says that its picture is not what the page shows when the real data comes
 * back. No full stop at the end, like every hint here.
 */
export function openHint(
  screen: Pick<CanvasScreen, "opens" | "route" | "state" | "steps" | "network"> & Partial<Pick<CanvasScreen, "id" | "app">>,
  address?: string,
): string {
  const on = screen.app ? ` in ${appWords(screen.app)}` : "";
  /* Replayed, the link lands in the state itself: nothing is left for the reviewer to press. */
  if (screen.id && replayedOpen(screen as Pick<CanvasScreen, "id" | "opens" | "route" | "state" | "app">)) return `Open ${screen.opens ?? screen.route}${on} in a new tab, in this state`;
  const where = openAddress(screen, address);
  const pressed = !screen.opens && screen.steps?.length ? `, then ${stepsInWords(screen.steps)}` : "";
  const data = (screen.network ?? []).length > 0 ? `. ${NETWORK_HINT}` : "";
  return `Open ${where}${on} in a new tab${pressed}${data}`;
}

export type CanvasViewport = {
  /** The width the page is laid out at, before the tile scales it down. */
  w: number;
  /** The height of the page's own viewport. Frames are viewports, never printouts. */
  h: number;
};

/**
 * One move between two screens, drawn as a real edge on the canvas.
 *
 * A flow is a graph, not a list. A screen can have several outgoing edges and several incoming ones, and the edges that
 * matter most leave the happy path: a skip, a close, an empty trip list. A row of frames with arrows between them says
 * the journey is linear, which is false about every real product, so the only way to say two screens are connected is
 * to name the move that connects them.
 *
 * `label` is what the person did, quoted from the surface wherever the surface has words for it ("Next", "Skip", "Add
 * Photo"), and phrased as a condition where the move has no button ("when they have no trips"). Nothing here invents
 * product copy.
 */
export type CanvasEdge = {
  /** Screen id the move starts at. */
  from: string;
  /** Screen id it lands on. */
  to: string;
  /** The press, or the condition. Kept short: it is drawn on the edge itself. */
  label?: string;
  /**
   * `step`   the spine of the journey: solid, and usually unlabeled, because left-to-right order already
   *          says "and then this one".
   * `branch` a move that leaves the happy path: dashed, so the spine still reads at a glance.
   *
   * There is no "back" kind: a Back button and a breadcrumb are things every developer already expects, and drawn
   * returns clutter the canvas for little information. An edge earns its place by saying something that cannot be
   * guessed from the frames themselves.
   */
  kind?: "step" | "branch";
  /**
   * Where on the source screen the move starts: the control the person pressed, named by its exact visible text ("Add
   * Photo") or, prefixed `css=`, by a selector for a control with no text of its own.
   *
   * Measured at capture time: the capture resolves it on the live page into a rectangle and writes the rectangle into
   * the manifest, and a spec that resolves to nothing or to more than one place fails the capture the way a missed
   * claim does, so a region cannot drift away from the control it points at. The flows view draws the measured regions
   * behind a toggle that is off by default (several ringed regions per frame overload a simple flow), numbered to pair
   * each region with its edge. Only edges whose move is a press on something visible take one; conditions ("When the
   * upload finishes") have no origin, and edges out of explanation frames cannot take one.
   */
  origin?: string;
  /**
   * Why a press edge has no origin, accepted only when nothing in the source frame can be pressed: the edge leaves an
   * explanation card with no picture, or the source frame is frozen history the capture never re-measures. From any live
   * frame the preflight requires `origin`: a `css=` selector names one of several alike or a control without words, and a
   * control shown only on hover is named from the frame that shows it. One short sentence naming which.
   */
  noOrigin?: string;
};

/** A journey, as a directed graph: the screens in it, and every move between them. */
export type CanvasFlow = {
  id: string;
  title: string;
  note: string;
  screens: CanvasScreen[];
  /** Every move. Both ends must name a screen in this flow; a dangling id is reported, never drawn. */
  edges: CanvasEdge[];
  /**
   * A set to compare, not a journey: drawn in the grouped view and left out of the flow view.
   *
   * Some groups only answer the grouped view's question, such as one screen photographed once per third-party provider
   * so the marks and the names can be checked against reality. In the flow view such a row of frames with no arrows,
   * beside real journeys, reads as one. A group that is not a user flow belongs only in the grouped screens.
   *
   * The screens are declared and captured like any others; this only decides which view draws them. A flow with this
   * set should have no edges: there is nothing to move between. A flow with no edges is drawn the same way without it
   * (`isJourney`); the preflight notes one that leaves it unsaid.
   */
  groupedOnly?: boolean;
  /**
   * One journey of a page split into several (a one-page app's tabs, doors and first run, `page-canvases.mjs`). The flow view
   * stacks journeys as it stacks every flow, in their order.
   */
  journey?: boolean;
  /**
   * Today's app, kept only as the before of a redesign: captured like any flow, drawn in no view. An exploration's `original`
   * and the `redesigns` of its screens, or of the screens of Grouped Screens and User Flows, name these frames, so the switch
   * under a frame flips to them and nothing of today's app is drawn as frames of its own. `snap.mjs --explore` writes one from
   * the question map; a redesign's canvas declares one by hand, usually taken from a second app (`app`).
   */
  reference?: boolean;
  /**
   * The app this flow's frames are photographed and opened on, by its name in `apps` of design-canvas/settings.json: the original
   * app run as a server of its own beside the redesign (`{ "apps": { "original": "http://localhost:3101" } }`). Absent: the project's own
   * app (`appUrl`). A screen's own `app` wins. Its frames keep their own route, steps, network rules and claims, all read on that app.
   */
  app?: string;
};

/**
 * Whether a flow is a journey, drawn in User Flows: it has at least one edge, and is neither a set to compare (`groupedOnly`) nor
 * today's app kept as a before (`reference`). A group with no edges is a set to compare whether or not it says so: drawn as a
 * flow it would be a column of frames with no arrows, which reads as a journey that is not there. Everything that asks whether a
 * flow is followed (the flow view, the opening device, the views a frame is drawn in, the preflight's walk of the arrows) asks
 * this. `journeyFlow` in tool/preflight-rules.mjs is the same rule for bare node.
 */
export function isJourney(flow: Pick<CanvasFlow, "edges" | "groupedOnly" | "reference">): boolean {
  return !flow.groupedOnly && !flow.reference && (flow.edges ?? []).length > 0;
}

/**
 * One design question, and the answers being compared. The third view.
 *
 * A flow says how a person moves through what exists. An exploration says what a surface could be: several genuinely
 * different answers to one question, drawn side by side at full size so they disagree with each other visibly. Rounds
 * are expressed as declaration rather than as a separate tool. A first round is five options when the reviewer gives no
 * number; after it, what was liked is the pick and is refined, and variations come only when the reviewer asks for them.
 * Rounds are unlimited. A frame can also carry a note and screenshots
 * of other systems (`sticky`, `evidence`), which are never options.
 *
 * It lives on this canvas because the two hard parts of judging options are already solved here: every frame is a real
 * route of the real app rather than a mockup imitating it, and the comment layer hands back the annotated picture of
 * the exact part being argued with. So explorations are one more tab beside the user flows and the grouped screens, and
 * their feedback goes through the same comment mechanism.
 *
 * There are no edges. Directions are alternatives, not steps: an arrow between two of them would claim a person can get
 * from one to the other, and only one of them will ever exist.
 *
 * Each screen is one direction, and its `label` is the direction's name, because that is what the reviewer says out
 * loud when choosing ("the panel one"). Two or more, or there is nothing to compare.
 *
 * An exploration is scaffolding, meant to be deleted. The other two views are permanent: a project keeps iterating on
 * its flows and its grouped screens and hands them to developers. An exploration is spent the moment it is decided: the
 * chosen direction moves into the groups and flows, its screens are deleted, and in time the whole tab can go. So:
 *
 *   - **The tab is data-driven.** No `explorations` means no third tab. Emptying the array removes the tab, and the
 *     view falls back rather than showing a canvas with nothing on it.
 *   - **Losing a screen is routine, not damage.** `capture.mjs` prunes the picture and the manifest entry of any
 *     screen the declaration stops naming, and a like or a dislike goes with the option it judged. A note does not:
 *     a section leaves with its notes through `explore-map.mjs --remove` or `--retire` (see
 *     `CanvasDeclaration.successors`), and any other frame with a note on it stays until the reviewer approves it.
 *   - **The app-code half goes with it.** A direction usually needs scaffolding to be reachable at a URL, so mark it
 *     `DELETE WITH: the <question> exploration` rather than with the canvas folder: it is the one part of an install
 *     that is deleted earlier than the rest.
 */
export type CanvasExploration = {
  id: string;
  /**
   * What this screen is: the panel's heading, and the first thing read.
   *
   * Name the surface, not the exercise: "The trip list while a photo upload is running", never "Option set A" and never
   * the question alone. A reviewer opening a canvas cold has to know what they are looking at before they can prefer
   * one version of it.
   */
  surface: string;
  /** The question those options answer: "Where does an upload's progress live?" In the map and the hand-over; the panel shows the surface. */
  title: string;
  /** What is at stake in the choice. Not a description of the options: the frames are the options. */
  note: string;
  /**
   * Which round this is: a number (1, 2, 3, and so on), or `"refined"` for the last round, one liked option refined
   * against the comments, a panel of one or of that option's own steps.
   *
   * A number, and no words are built from it: the tab has no round heading, because it holds more kinds of work than
   * rounds. The round logic (`explore-map.mjs`) still reads it.
   */
  round?: number | "refined";
  /**
   * The rows are pages, not options. A panel that walks several pages of one area (a page per row, its surfaces running
   * beside it under `under`) is not a choice between them, so its rows carry no number and no verdict buttons. A deep
   * dive into one area draws every page of a group in one panel.
   */
  pages?: boolean;
  /**
   * The screen being redesigned: the id of a screen this declaration already draws in its permanent views.
   *
   * Never a frame of its own on the panel: every option's switch shows today's same state (`CanvasScreen.redesigns`).
   * Only an exploration that compares with today's design has one; the switches and the oracle read it then. A
   * pointer, never a second declaration: the switch reuses the screen's existing shot, so nothing is captured twice.
   * The preflight fails an exploration whose frames switch to today's design without one, and one naming an id the
   * permanent views do not declare.
   */
  original?: string;
  /**
   * Whether the options are built over real code, normally left out: the preflight decides from the files `original`
   * reaches (data calls, mutations, server actions, route handlers, stores, permission checks mean `"real-code"`, none of
   * them `"simple"`) and says which in one line. Set it only when the reviewer says otherwise.
   *
   * In `"real-code"` mode each option is a UI-only file over the original's hooks, handlers and data (the preflight refuses
   * one that makes data calls of its own), the chosen one is folded into the original's files, and `tool/parity.mjs` fails
   * the round when anything those files did at the exploration's first capture is gone.
   */
  mode?: "real-code" | "simple";
  /**
   * The question this panel continues, when one question is drawn in several panels (a map state's `group`): the id of the
   * question's first panel. A verdict on any of its panels counts for the whole question, and the Hand Off names it once.
   */
  question?: string;
  /**
   * The options under comparison, in the order they are numbered, plus, after any option, the later steps of its flow,
   * each marked `under: "<option-id>"` (see `CanvasScreen.under`). An option is one screen when one is enough and a
   * whole journey when its design demands one.
   *
   * The canvas draws 1, 2, 3 on the options from this order, because a reviewer says "number three" out loud, not a
   * name read off a frame. Each option's `note` is what makes it different from its neighbors, not what it is, which
   * the surface above already said.
   */
  screens: CanvasScreen[];
};

/** The address of the project's Design System canvas, `/design-canvas/design-system`. */
export const DESIGN_SYSTEM_SLUG = "design-system";

export type CanvasDeclaration = {
  title: string;
  note: string;
  /**
   * The part of the product this canvas belongs to, named the way the product's own navigation names it ("Trips",
   * "Settings"). The index page groups canvases under these headings, in the order the declaration first names each
   * one, so a project with many canvases reads like its own menu. Optional: canvases without one are listed first,
   * ungrouped.
   */
  section?: string;
  /**
   * Where the canvas stands in the project's list of canvases, lowest first: for a canvas of the whole app, snap writes 0 for the
   * first run, then the app's main navigation in its order, settings last. The home page and the canvas switcher list the
   * canvases with an order first by it, then the rest A to Z (`byCanvasOrder`). Optional.
   */
  order?: number;
  /**
   * The project's Design System canvas: one per project, added by the canvas's own server once the Design System is
   * photographed (`DESIGN_SYSTEM_SLUG`). It draws the Design System view alone. Never written in a declaration.
   */
  system?: boolean;
  /**
   * The canvas shows a redesign of existing screens (`snap.mjs --redesign` writes it when it declares the canvas). Every frame
   * of Grouped Screens and User Flows then says which original it redesigns (`CanvasScreen.redesigns`, an original frame's id
   * or null for a new screen), before any original is declared: the preflight and the check refuse the frames that say nothing.
   * Optional: a canvas without it is held to that only once it holds an original.
   */
  redesign?: boolean;
  /** The viewport every screen is judged at unless it overrides it. Also the desktop device's viewport. */
  viewport: CanvasViewport;
  /**
   * The viewport each device is photographed at, for a declaration that has more than one.
   *
   * `desktop` falls back to `viewport` above, so a canvas that only adds phones writes one entry; `tablet` falls back to
   * `TABLET_VIEWPORT` (1024 by 768, landscape), and a tablet screen in the other orientation gives its own `viewport`.
   * A device with no screens has no frames on this canvas: the switch opens on what to ask for.
   *
   * A phone here is a real device size (390 by 844 is an iPhone 15), and the same rule applies as everywhere else: the
   * picture is one viewport tall, and only a frame that asks for `fullPage` is captured whole.
   *
   * Two optional names say which devices these are, where a tab holds more than one kind of them (a regular phone and a
   * foldable's two folds): `name` is the regular device's ("iPhone 17 Pro") and `foldable` the foldable's ("Duo"). Frame names
   * on such a tab are built as "<name>: <screen>", "<foldable> Folded: <screen>" and "<foldable> Unfolded: <screen>"
   * (core/frame-name.ts); without them the canvas's own words stand in ("Phone", "Phone Folded").
   */
  devices?: Partial<Record<CanvasDevice, CanvasViewport & { name?: string; foldable?: string }>>;
  /**
   * How big a frame is drawn on the canvas, as a fraction of the size the page really is. 0.8 puts a 1440px desktop
   * page on the canvas at ~1150px: a page being looked at, not a thumbnail of one. The frame is scaled, never reflowed:
   * the app still lays out at its authored width, so what is judged is the real design and not the tablet breakpoint.
   */
  frameScale: number;
  flows: CanvasFlow[];
  /**
   * What the sections are, and what belongs in each one, so a screen added later cannot land in the wrong place.
   *
   * `CanvasScreen.kind` is a free string, so without this a new screen's section is a guess, and on a large canvas an
   * error state ends up filed beside the happy path. Declared, placement is a checked decision: `whatBelongs` is a
   * sentence the next agent reads before choosing, and the preflight fails any screen whose `kind` is not one of these. A
   * new section is possible (add it here, deliberately); drifting into the wrong one is not.
   *
   * Optional: without it any `kind` is accepted and nothing is checked.
   */
  kinds?: { id: string; whatBelongs: string }[];
  /**
   * Text that must appear on no captured frame of this canvas: the tripwire for surfaces that cover pages.
   *
   * A real app brings back its first-run and promo overlays in the capture browser, because their dismissals live in
   * localStorage and localStorage is per origin: the capture origin has never dismissed anything. Per-screen claims
   * cannot catch them, because the page's own text is still in the DOM under the overlay, so every claim passes while
   * every picture is wrong. Listing the overlay's text here ("Welcome to…", a promo's "Don't show this again") fails
   * every polluted frame at capture time.
   *
   * Checked with the same reach as `expect`: the frame's own document and every same-origin frame inside it.
   */
  forbid?: string[];
  /**
   * The edges of this canvas's coverage, kept so a declaration that has them still reads. No tool reads them now: coverage
   * is a note of the preflight (the dialogs, sheets, menus and addresses the screens' `source` files reach that no frame
   * shows, `coverageGaps` in tool/preflight-rules.mjs), which fails nothing and takes no exclusions. `exclude` named a part
   * left out (a folder or a file, a `lines` range of one file, or exact copy as `text`) with the reason; `notShown` a string
   * the code holds and never renders, with the reason.
   */
  coverage?: {
    exclude?: Array<{ path: string; lines?: [number, number]; why: string } | { text: string; why: string }>;
    notShown?: Array<{ text: string; why: string }>;
  };
  /**
   * What the capture does to the page's data on every frame of this canvas: the same rules as `CanvasScreen.network`,
   * plus the one that only a canvas may declare.
   *
   *   network: [{ writes: "allow" }]
   *
   * Writes are blocked by default: every write no screen rule handles (a GraphQL mutation, an upload, a REST call, a server
   * action) is aborted before it leaves the browser and logged under its frame, so no capture can change the account it
   * is photographing, even by accident: a press in a frame's steps can reach a Save. `writes: "abort"` says that default
   * out loud and may be left out. `writes: "allow"` lets saves reach the server, which is dangerous: only for an app whose
   * data is a throwaway sandbox nobody else uses. Any other rule here applies to every frame whose page asks for the
   * operation, proves nothing, and is replaced by a screen's own rule for the same operation. Both the capture and the
   * oracle's Open pass read it.
   */
  network?: CanvasNetworkRule[];
  /**
   * Optional third view. A declaration with none has two tabs.
   */
  explorations?: CanvasExploration[];
  /**
   * Where a renamed frame's comments go, by frame id: `{ "task-list": "tasks-overview" }`. For renames only: the same
   * screen under another id.
   *
   * A comment is pinned to a frame, and a frame that leaves the declaration takes the only place its pins can be seen: the
   * canvas draws no pin without a picture and the review bar cannot walk to one. For a renamed frame the capture moves its
   * notes to the new id (the region, the words, the thread and the consumed state unchanged, `movedFrom` recording where
   * they sat) before it does anything else, and its place in the waiting queue goes with them. A chain (`a: "b"`,
   * `b: "c"`) is followed to the frame still declared. `null` is the same as no entry.
   *
   * Any other frame keeps its place until the reviewer approves the notes on it: a frame that is gone with a note on it,
   * read or not, worked or not, and no entry here refuses the run in the capture and the preflight, naming the frame and
   * the comment ids. The only ways out without an entry go with an exploration: a section taken out with
   * `explore-map.mjs --remove` takes the notes on its frames with it, each listed, and `explore-map.mjs --retire` hands each
   * worked note whose fix is shown on one of the canvas's own screens (`drain.mjs --shown-on`) to the first of those frames
   * still declared. A like or a dislike is not a note: a verdict goes with the option it judged.
   *
   * It is data about the past, so an entry may stay in the declaration forever and does no harm; the preflight says
   * when one no longer has any comment left to move.
   */
  successors?: Record<string, string | null>;
};

/**
 * Several canvases in one project, keyed by the slug that addresses them: `/design-canvas/<slug>`.
 *
 * Each canvas has its own URL. The slug is the whole of the separation: it addresses the page, and it namespaces the
 * shots and the comments, so two canvases cannot photograph over each other's pictures or mix their reviews.
 *
 * A slug is lowercase, digits and dashes: it is a URL segment and a directory name at the same time.
 */
export type CanvasRegistry = Record<string, CanvasDeclaration>;

/** What `byCanvasOrder` reads from a canvas. */
export type OrderedCanvas = { title: string; order?: number | null; system?: boolean };

/**
 * The one order the project's canvases are listed in, on the home page and in the canvas switcher alike: the Design System
 * first, then the canvases with an `order` by it (ties by title), then the rest A to Z by title. A comparator for `Array.sort`.
 */
export function byCanvasOrder(a: OrderedCanvas, b: OrderedCanvas): number {
  if (Boolean(a.system) !== Boolean(b.system)) return a.system ? -1 : 1;
  const ordered = (one: OrderedCanvas) => typeof one.order === "number" && Number.isFinite(one.order);
  if (ordered(a) !== ordered(b)) return ordered(a) ? -1 : 1;
  if (ordered(a) && a.order !== b.order) return (a.order as number) - (b.order as number);
  return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });
}

/**
 * The screen a canvas's home card shows before its first cover is taken: in its first section (Grouped Screens order), the first
 * pictured screen that is a page at rest, one reached with no steps (a sheet or a dialog over a dimmed page is opened by steps);
 * then the first such screen in a later section; then the first pictured screen at all. Explanation panels are never one.
 */
export function restingScreen<S extends { id: string; steps?: unknown[]; explain?: string }>(sections: S[][], pictured: (id: string) => boolean): S | null {
  const shown = sections.map((one) => one.filter((screen) => !screen.explain && pictured(screen.id)));
  const atRest = (screen: S) => !screen.steps || screen.steps.length === 0;
  return shown[0]?.find(atRest) ?? shown.flat().find(atRest) ?? shown.flat()[0] ?? null;
}

/** Rejects anything that cannot be both a URL segment and a directory name. */
export const CANVAS_SLUG = /^[a-z0-9][a-z0-9-]*$/;

/**
 * True where the tool must not exist at all: a production environment. The viewer reads `NODE_ENV` from the environment its
 * page carries (`window.__DESIGN_CANVAS_ENV__`, set by the canvas's server, see tool/app/build.mjs); the Design System specimen
 * page, which runs inside the app, reads it from the app's own build.
 *
 * Both names stay written out in full, because a bundler replaces `process.env.<NAME>` only as written.
 */
export function canvasHidden(): boolean {
  try {
    /* The canvas's own production build (`production-app.mjs`, `NEXT_PUBLIC_CANVAS_PINS=1`) keeps the specimen page, which the
       Design System capture photographs from it; any other production build has no trace of the tool. */
    return process.env.NODE_ENV === "production" && process.env.NEXT_PUBLIC_CANVAS_PINS !== "1";
  } catch {
    /* The page has no `process`. Either its build replaced `NODE_ENV` with "production" and nothing else (a Vite build), or
       it replaced neither and cannot say which build made it: both are treated as production. */
    return true;
  }
}

/**
 * The viewport a screen is photographed at: its own (a tablet screen in the other orientation), else its device's, else
 * the canvas's. A tablet with no declared size is `TABLET_VIEWPORT`.
 */
export function viewportFor(
  screen: CanvasScreen,
  declaration: CanvasDeclaration,
): CanvasViewport {
  if (screen.viewport) return screen.viewport;
  const device = screen.device ?? DEFAULT_DEVICE;
  return declaration.devices?.[device] ?? (device === "tablet" ? TABLET_VIEWPORT : declaration.viewport);
}

/**
 * Which devices this canvas actually has, in a fixed order (`CANVAS_DEVICES`), derived from the screens rather than
 * declared, because a `devices` map with an entry nobody uses has nothing to show. The switch still offers every device;
 * this says which hold frames, and the first of them is the one the canvas opens on.
 */
export function devicesOf(declaration: CanvasDeclaration): CanvasDevice[] {
  const seen = new Set(
    allScreens(declaration).map(({ screen }) => screen.device ?? DEFAULT_DEVICE),
  );
  return CANVAS_DEVICES.filter((one) => seen.has(one));
}

/**
 * The device a canvas opens on: the one that holds most of its screens, so a phone-only app, whose desktop holds only the page a
 * desktop visitor meets, opens on the phone; on a tie, the first of them in the switch's order (`CANVAS_DEVICES`). Explanation
 * frames are no screens of the app and are not counted. A reviewer's kept place, and a phone app's Design System, are decided by
 * the canvas view before this.
 */
export function openingDevice(declaration: CanvasDeclaration): CanvasDevice {
  const counts = new Map<CanvasDevice, number>();
  for (const { screen, view } of allScreens(declaration)) {
    if (view === "explain") continue;
    const device = screen.device ?? DEFAULT_DEVICE;
    counts.set(device, (counts.get(device) ?? 0) + 1);
  }
  let best: CanvasDevice | null = null;
  for (const one of CANVAS_DEVICES) if ((counts.get(one) ?? 0) > (best ? counts.get(best) ?? 0 : 0)) best = one;
  return best ?? DEFAULT_DEVICE;
}

/** A device's name as the switch and its hints say it. */
export const DEVICE_NAME: Record<CanvasDevice, string> = { desktop: "Desktop", tablet: "Tablet", phone: "Phone" };

/**
 * A screen for the twin rules: the screen itself, or the screen with what `allScreens` says about it (`view`, the other `app` its
 * flow is taken from, the group it sits in). Plain screens are read as frames of the permanent views of the project's own app.
 */
export type TwinEntry = CanvasScreen | { screen: CanvasScreen; view?: string; app?: string; groupId?: string };

/** One device's twin of a screen that the canvas found by itself, and the other screens of the same page and state it passed over. */
export type InferredTwin = { device: CanvasDevice; twin: string; passedOver: string[] };

/**
 * The route of an exploration frame the round writes (`roundFrames` in tool/explore-map.mjs): the option's own page
 * (`<page>/design-canvas/explore/<slug>/<question>/<option>?state=<state>`), or today's page with the option in its query
 * (`<page>?explore=<slug>/<question>/<option>&state=<state>`). The question is one device's, so it is left out of the identity.
 */
const EXPLORE_PAGE = /^(.*?)\/design-canvas\/explore\/([^/?#]+)\/[^/?#]+\/([^/?#]+)\?(?:[^#]*&)?state=([^&#]+)/;
const EXPLORE_QUERY = /[?&]explore=([^/&#]+)\/[^/&#]+\/([^&#]+)&(?:[^#]*&)?state=([^&#]+)/;

function routeKey(route: string): string {
  const page = EXPLORE_PAGE.exec(route);
  if (page) return JSON.stringify(["explore", page[1].replace(/\/+$/, "") || "/", page[2], page[3], page[4]]);
  const query = EXPLORE_QUERY.exec(route);
  if (query) return JSON.stringify(["explore", route.split(/[?#]/)[0].replace(/\/+$/, "") || "/", query[1], query[2], query[3]]);
  const [rest, hash = ""] = route.split("#");
  const [path, search = ""] = rest.split("?");
  const params = search.split("&").filter(Boolean).sort();
  return JSON.stringify([path.replace(/\/+$/, "") || "/", params, hash]);
}

/** The name of the last thing pressed or pointed at, or null when there is none or it is found by a selector, which names no control. */
function lastPress(screen: CanvasScreen): string | null {
  const presses = (screen.steps ?? []).flatMap((step) => {
    const one = step as { click?: string; hover?: string };
    const target = one.click ?? one.hover;
    return typeof target === "string" ? [target] : [];
  });
  const last = presses.at(-1);
  return last && !last.startsWith("css=") ? last.trim().toLowerCase() : null;
}

const words = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
const claimsOf = (screen: CanvasScreen) =>
  new Set((Array.isArray(screen.expect) ? screen.expect : screen.expect ? [screen.expect] : []).map(words).filter(Boolean));
/** A fold frame's name says its fold after the words its other device uses ("Library, Unfolded"). */
const labelOf = (screen: CanvasScreen) => (screen.fold ? words(screen.label ?? "").replace(/,\s*(un)?folded$/, "") : words(screen.label ?? ""));
/** An id without the device it ends in (`home--phone`, `home-tablet`), the explorer's and the usual hand-written way. */
const stemOf = (id: string) => id.replace(/-{1,2}(desktop|tablet|phone)$/, "");

/**
 * Each screen's twins: the same screen on each other device, at most one per device, in `CANVAS_DEVICES` order. Two screens on
 * different devices are the same screen when they are the same page in the same state, however each was reached.
 *
 * A declared `twin` always wins. It is read on either side, so the links are read both ways and followed through: a phone and a
 * tablet screen that both name the desktop one are each other's twins too. Nearer links win a device: a screen's own `twin` first,
 * then the screens naming it, then theirs, so when two sides disagree each side's own word holds for it.
 *
 * Where nothing is declared for a device, the canvas finds the twin itself, from what the declaration says the frame is:
 * - the same page: the same app, the same route (its query in any order), the same pin (`state`), the same data rules (`network`)
 *   and the same planted storage (`storage`). Anything else is another page or another state, and never a twin.
 * - the same state on that page, the closest kind of proof first: the same steps (or an exploration frame of the same option and
 *   state, whichever device's question drew it), else the same name (`label`, which names a surface the same on every device)
 *   unless the two prove themselves by different words (`expect`), else the same words proving both and the same last press.
 * - only a frame of the same tab family: a frame of Grouped Screens and User Flows with another of those, an exploration frame
 *   with another exploration frame. A reference flow (the originals behind the switch) and an explanation frame are drawn on no
 *   device of their own, so they have none, and a repeat of a frame (`repeats`) is never chosen over the frame it repeats.
 * - a foldable phone's two folds are one device: they are never each other's twins, and a desktop or tablet frame whose state
 *   the phone shows on both folds jumps to the unfolded one, the inner screen.
 * Where two screens of another device fit equally, the closest wins (the same id but for its device, then the same group, then
 * the first declared) and `notes` says which it linked. Where nothing fits, the screen has no twin there.
 */
export function twinPlan(entries: TwinEntry[]): {
  twins: Map<string, CanvasScreen[]>;
  inferred: Map<string, InferredTwin[]>;
  notes: string[];
} {
  const all = entries.map((entry) => ("screen" in entry && entry.screen && typeof entry.screen === "object" ? entry : { screen: entry as CanvasScreen }));
  const screens = all.map((one) => one.screen);
  const deviceOf = (screen: CanvasScreen) => screen.device ?? DEFAULT_DEVICE;
  const byId = new Map(screens.map((one) => [one.id, one]));
  const links = new Map<string, CanvasScreen[]>();
  const link = (from: CanvasScreen, to: CanvasScreen) => {
    if (!links.has(from.id)) links.set(from.id, []);
    links.get(from.id)!.push(to);
  };
  /* Own word first: every declared `twin` is added before any reverse link. */
  for (const one of screens) {
    const other = one.twin ? byId.get(one.twin) : undefined;
    if (other && other.id !== one.id) link(one, other);
  }
  for (const one of screens) {
    const other = one.twin ? byId.get(one.twin) : undefined;
    if (other && other.id !== one.id) link(other, one);
  }
  const declared = new Map<string, Map<CanvasDevice, CanvasScreen>>();
  for (const start of screens) {
    if (!links.has(start.id)) continue;
    const own = deviceOf(start);
    const taken = new Map<CanvasDevice, CanvasScreen>();
    const seen = new Set([start.id]);
    const queue = [start];
    while (queue.length > 0) {
      for (const next of links.get(queue.shift()!.id) ?? []) {
        if (seen.has(next.id)) continue;
        seen.add(next.id);
        queue.push(next);
        const device = deviceOf(next);
        if (device !== own && !taken.has(device)) taken.set(device, next);
      }
    }
    if (taken.size > 0) declared.set(start.id, taken);
  }

  /* The page each screen shows, for the screens that can have an inferred twin at all. */
  type Candidate = { screen: CanvasScreen; device: CanvasDevice; group: string; order: number; explore: boolean };
  const byPage = new Map<string, Candidate[]>();
  const pageOf = new Map<string, string>();
  all.forEach((entry, order) => {
    const { screen } = entry;
    const view = "view" in entry ? entry.view : undefined;
    if (!screen.route || screen.explain || view === "reference" || view === "explain") return;
    const route = routeKey(screen.route);
    const explore = view === "exploration" || (view === undefined && Boolean(screen.under || screen.byOption)) || route.startsWith('["explore"');
    const app = ("app" in entry ? entry.app : undefined) ?? screen.app ?? "";
    const key = JSON.stringify([explore ? "explore" : "views", app, route, screen.state ?? "", screen.network ?? [], screen.storage === undefined ? "unset" : screen.storage]);
    pageOf.set(screen.id, key);
    if (!byPage.has(key)) byPage.set(key, []);
    byPage.get(key)!.push({ screen, device: deviceOf(screen), group: ("groupId" in entry ? entry.groupId : undefined) ?? "", order, explore: route.startsWith('["explore"') });
  });

  /** How close a screen of the same page is to being the same state: 3 the same presses, 2 the same name, 1 the same words and press. */
  const closeness = (one: Candidate, other: Candidate): number => {
    if (one.explore && other.explore) return 3;
    if (JSON.stringify(one.screen.steps ?? []) === JSON.stringify(other.screen.steps ?? [])) return 3;
    const [a, b] = [claimsOf(one.screen), claimsOf(other.screen)];
    const contradicts = a.size > 0 && b.size > 0 && ![...a].some((line) => b.has(line));
    if (labelOf(one.screen) && labelOf(one.screen) === labelOf(other.screen) && !contradicts) return 2;
    const sameWords = a.size > 0 && a.size === b.size && [...a].every((line) => b.has(line));
    const press = lastPress(one.screen);
    if (sameWords && press && press === lastPress(other.screen)) return 1;
    return 0;
  };
  const FOLD_RANK = { unfolded: 0, undefined: 1, folded: 2 } as Record<string, number>;

  const inferred = new Map<string, InferredTwin[]>();
  const notes: string[] = [];
  const out = new Map<string, CanvasScreen[]>();
  for (const entry of all) {
    const { screen } = entry;
    const own = deviceOf(screen);
    const mine = declared.get(screen.id) ?? new Map<CanvasDevice, CanvasScreen>();
    const found = new Map<CanvasDevice, CanvasScreen>(mine);
    const key = pageOf.get(screen.id);
    const self = key ? byPage.get(key)!.find((one) => one.screen.id === screen.id) : undefined;
    for (const device of CANVAS_DEVICES) {
      if (device === own || found.has(device) || !key || !self) continue;
      /* A screen whose own declared twin on this device is another screen is not free to be inferred as this one's. */
      const fits = byPage
        .get(key)!
        .filter((other) => other.device === device && !other.screen.repeats)
        .filter((other) => {
          const theirs = declared.get(other.screen.id)?.get(own);
          return !theirs || theirs.id === screen.id;
        })
        .map((other) => ({ other, close: closeness(self, other) }))
        .filter((one) => one.close > 0);
      if (fits.length === 0) continue;
      const best = Math.max(...fits.map((one) => one.close));
      const ranked = fits
        .filter((one) => one.close === best)
        .map((one) => one.other)
        .sort(
          (a, b) =>
            (FOLD_RANK[String(a.screen.fold)] ?? 1) - (FOLD_RANK[String(b.screen.fold)] ?? 1) ||
            Number(stemOf(b.screen.id) === stemOf(screen.id)) - Number(stemOf(a.screen.id) === stemOf(screen.id)) ||
            Number(b.group === self.group) - Number(a.group === self.group) ||
            a.order - b.order,
        );
      const pick = ranked[0];
      /* Two folds of one state are one screen held two ways, not a choice between screens. */
      const passedOver = ranked.slice(1).filter((one) => !(one.screen.fold && pick.screen.fold && one.screen.fold !== pick.screen.fold)).map((one) => one.screen.id);
      found.set(device, pick.screen);
      if (!inferred.has(screen.id)) inferred.set(screen.id, []);
      inferred.get(screen.id)!.push({ device, twin: pick.screen.id, passedOver });
      if (passedOver.length > 0)
        notes.push(
          `twins: "${screen.id}" (${DEVICE_NAME[own].toLowerCase()}) jumps to "${pick.screen.id}" on the ${device}, the closest of ${passedOver.length + 1} ${device} frames of the same page and state ` +
            `(also ${passedOver.map((id) => `"${id}"`).join(", ")}): give "${screen.id}" a "twin" to choose another`,
        );
    }
    const twins = CANVAS_DEVICES.flatMap((one) => (found.has(one) ? [found.get(one)!] : []));
    if (twins.length > 0) out.set(screen.id, twins);
  }
  return { twins: out, inferred, notes };
}

/** Each screen's twins on the other devices, declared or found (`twinPlan`). */
export function twinsByDevice(entries: TwinEntry[]): Map<string, CanvasScreen[]> {
  return twinPlan(entries).twins;
}

/**
 * Every screen in a declaration, from both views and the explorations, with the group it belongs to.
 *
 * Use it wherever a screen is found by id (the shots route's id guard, a comment's denormalized label, the oracle's
 * duplicate-address check), so none of them silently misses the explorations.
 */
export function allScreens(declaration: CanvasDeclaration): Array<{
  screen: CanvasScreen;
  /** The flow or exploration it sits in. Recorded on a comment so the file reads on its own. */
  groupId: string;
  groupTitle: string;
  /**
   * Which views draw it. A flow screen appears in both permanent views; the screens of a flow that is no journey
   * (`isJourney`: `groupedOnly`, or no edges) appear only in the grouped one; an exploration direction appears only in the third; an explanation frame appears only in the flows
   * and is never captured. The oracle needs the difference to count frames per view, and it is served rather than
   * inferred, because a quietly wrong count lets a canvas pass every check while missing frames.
   */
  view: "flow" | "kinds" | "flowOnly" | "exploration" | "explain" | "reference";
  /** An exploration screen's question: its panel's `question`, else the panel itself. */
  question?: string;
  /** The second app the frame is taken from (its own `app`, else its flow's), absent for the project's own app. */
  app?: string;
}> {
  return [
    ...declaration.flows.flatMap((flow) =>
      flow.screens.map((screen) => ({
        screen,
        groupId: flow.id,
        groupTitle: flow.title,
        ...(screen.app ?? flow.app ? { app: screen.app ?? flow.app } : {}),
        /* "flow" is drawn by both permanent views, "kinds" only by the grouped one, "flowOnly" only by
           the flows, and "explain" only by the flows with no capture behind it. See `isJourney` and
           `groupedOnly` on the flow, and `flowOnly` and `explain` on the screen. */
        view: (flow.reference
          ? "reference"
          : screen.explain
          ? "explain"
          : !isJourney(flow)
            ? "kinds"
            : screen.flowOnly
              ? "flowOnly"
              : "flow") as "flow" | "kinds" | "flowOnly" | "explain" | "reference",
      })),
    ),
    ...(declaration.explorations ?? []).flatMap((exploration) =>
      exploration.screens.map((screen) => ({
        screen,
        groupId: exploration.id,
        groupTitle: exploration.title,
        view: "exploration" as const,
        question: exploration.question ?? exploration.id,
      })),
    ),
  ];
}

/**
 * One captured screen, as recorded by `capture.mjs`. The manifest is the receipt: a picture on a canvas cannot be
 * interrogated the way a live page can, so everything that was true when the shutter opened is written down here, and
 * the canvas shows it.
 */
export type CanvasShot = {
  screenId: string;
  /** The exact address that was open, pinned state included. */
  url: string;
  file: string;
  /** Pixel size of the image. `w` is the viewport the page was laid out at; `h` is one viewport, or the whole page
   *  (up to 8000px) for a `fullPage` frame whose page runs past one viewport. */
  w: number;
  h: number;
  /** True when this is the whole page rather than one viewport (`CanvasScreen.fullPage`). */
  wholePage?: boolean;
  /**
   * What took the picture, when it was not the capture browser: `"simulator"` is the iOS Simulator reached by deep links
   * (`capture-sim.mjs`); `"ios-simulator"` and `"android-emulator"` are a phone steered by a driver. Absent means the browser.
   */
  backend?: "simulator" | "ios-simulator" | "android-emulator";
  /**
   * On a device frame only: true when its `claims` were read from the app (a driver that reads the app's tree); false when they
   * were only declared (a deep link reads nothing back) and are listed as `claimsDeclared`, to be checked by eye. Absent on a
   * browser frame.
   */
  claimsVerified?: boolean;
  /** On a device frame only: the phone or tablet that took it, by name ("iPhone 17 Pro"). */
  device?: string;
  bytes: number;
  /**
   * Device pixels per CSS pixel in the picture and its small copy (settings `pictureScale`). Absent means 1. `w`, `h`,
   * `small` and every box on the shot stay in CSS pixels, so a reader that cuts or compares the picture by them
   * multiplies by this first.
   */
  scale?: number;
  /** The quarter-scale copy in `small/`, drawn while the frame is small on screen. Absent on older shots. */
  small?: { w: number; h: number };
  capturedAt: string;
  /** Every claim the screen declares, and whether it was actually in the page when it was captured. */
  claims: Array<{ claim: string; met: boolean }>;
  /**
   * Two consecutive captures came out identical: the proof that the picture is of a settled design rather than of a
   * page mid-animation or mid-load, because a page that is still moving cannot produce the same bytes twice. `tries` is
   * how many attempts that took.
   */
  stable: boolean;
  tries: number;
  /** Content hash. A comment records the hash it was drawn on, so a recapture can flag it as stale. */
  hash: string;
  /**
   * Where each outgoing edge starts, measured on the live page at the moment of capture: one entry per declared
   * `CanvasEdge.origin` on this screen, with the control's rectangle in picture pixels. The flows view draws these as
   * the interaction-origin rings; a declared origin the capture cannot measure fails the frame. Absent when the screen declares no
   * origins.
   */
  origins?: Array<{
    /** The edge this region belongs to: its target screen id. */
    to: string;
    /** The declared spec, verbatim, so declaration and measurement can be matched one to one. */
    origin: string;
    x: number;
    y: number;
    w: number;
    h: number;
  }>;
  /**
   * The Design System parts the picture draws, by set id, one box per instance in picture pixels (`drawn-parts.mjs`), each with
   * the variant look it matched when its card has one. Measured where the page keeps React's records; absent otherwise. The
   * frame's chips name them.
   */
  parts?: Record<string, Array<{ x: number; y: number; w: number; h: number; look?: string }>>;
  /** The raw controls screen code drew instead of a Design System part, by job, each with its writer and look. */
  copies?: Record<string, Array<{ x: number; y: number; w: number; h: number; by?: string; look?: string }>>;
};

export type CanvasShotManifest = {
  contract: string;
  capturedAt: string;
  viewport: CanvasViewport;
  shots: CanvasShot[];
  /**
   * What each exploration started from, by exploration id, recorded by its first capture: the commit checked out then,
   * the files its original screen reached, and its mode. The parity check compares with it. A real-code exploration that
   * is no longer declared keeps its base (`retired`) until its check passes.
   */
  bases?: Record<string, CanvasExplorationBase>;
};

/** One exploration's base (`CanvasShotManifest.bases`). Written by `capture.mjs`, read by `tool/parity.mjs`. */
export type CanvasExplorationBase = {
  exploration: string;
  mode: "real-code" | "simple";
  /** The `original` screen's id, and the `source` entries its files were walked from. */
  original: string;
  entries: string[];
  commit: string;
  recordedAt: string;
  /** The code files the original reached at that commit, repo-relative. */
  files: string[];
  /** Files that had uncommitted changes when the base was recorded: those lines are not part of it. */
  dirty?: string[];
  retired?: boolean;
  /** Set when the base was moved to a newer commit (`parity.mjs --base`). */
  movedAt?: string;
};

/**
 * Where a comment points, on a picture: a rectangle drawn around the thing being talked about, in percentages of the
 * frame so it means the same at any zoom and any capture size.
 *
 * No selector is available here. What the agent gets instead is stronger for a design note: the screenshot with the
 * outline drawn on it, so the region in question is visible rather than described.
 */
export type CanvasRegion = {
  /** 0-100 from the left edge of the frame. */
  xPct: number;
  /** 0-100 from the top. */
  yPct: number;
  wPct: number;
  hPct: number;
};

/**
 * What kind of thing a reviewer left on a screen.
 *
 * A verdict is a comment: like and dislike work exactly as comments do, with predefined words saved on the picture.
 * That way a verdict inherits the hand-off's draining mechanism: the agent marks a done comment consumed (`drain.mjs`,
 * which PATCHes `{ id, consumed: true }`), which stops it being handed over twice and brings the count down. A verdict in its own
 * array would need a parallel consumed flag, count and prompt line, and an agent that missed any one of them would
 * leave the count stuck.
 *
 * `note` is the default when the field is missing.
 */
export type CanvasCommentKind = "note" | "like" | "dislike";

export type CanvasComment = {
  id: string;
  flowId: string;
  screenId: string;
  /**
   * Where the reviewer wrote it: the canvas tab (`view`: "kinds", "flows", "explore") and the group of the frame it was drawn on
   * there (`group`: the section on Grouped Screens, the flow on User Flows, the question on Exploration), since one screen can be
   * drawn on several tabs and in several groups. The comment is drawn, reviewed and approved there only. Absent on a comment
   * written before it was recorded: it lives where the review row has always placed it (`commentShownAt`).
   */
  writtenOn?: { view: string; group: string };
  /**
   * Absent means `note`. Verdict kinds carry a whole-frame region and predefined words, they never draw a pin
   * (the frame's own button is their readout), and they are replaced rather than appended: one screen holds at
   * most one verdict.
   */
  kind?: CanvasCommentKind;
  /** Denormalized so the JSON file reads on its own, without the declaration beside it. */
  label: string;
  route: string;
  state: string | null;
  region: CanvasRegion;
  /** The screenshot with this comment's outline drawn on it. Repo-relative. Open it, look inside it. */
  image: string;
  note: string;
  /** The pictures the reviewer attached to these words, in the order added (`core/attachment-files.mjs`). */
  attachments?: CanvasAttachment[];
  createdAt: string;
  /**
   * An agent has read this comment. Not the same as done: consumed stops it being read twice,
   * nothing more.
   */
  consumedAt?: string | null;
  /** The frames whose pictures show the fix, named when the comment was marked worked (`drain.mjs --shown-on`). */
  shownOn?: string[];
  /** The reviewer rewrote the words from the pin. The region and the picture are untouched by an edit. */
  editedAt?: string | null;
  /**
   * Rounds of this comment that have already been answered, oldest first. Written when the reviewer looks at
   * a recaptured screen, decides it is still wrong, and dismisses it with another round of feedback: the note
   * becomes the new words and the old ones move here, so the agent can see what it already tried. A question a round asked
   * that was answered only after it was sent back (`PATCH { id, answer, round }`) carries `answeredAt`, and the canvas opens
   * that round so the answer is seen under its question.
   */
  history?: Array<{
    note: string;
    at: string;
    /** The pictures the reviewer attached to that round's words. */
    attachments?: CanvasAttachment[];
    answer?: string;
    answeredAt?: string;
    /** The options that round's answer offered, and what the reviewer sent back on them. */
    options?: string[];
    reply?: CanvasReply;
    /** The pictures that round's answer showed, on its words and on each of its options. */
    answerPictures?: CanvasAttachment[];
    optionPictures?: CanvasAttachment[][];
    /** The agent's question in that round's box, with the reviewer's answer. */
    question?: { text: string; at: string; options?: string[]; reply?: CanvasReply } & AgentPictures;
  }>;
  /**
   * When a Hand Off carried this record (`core/note-state.mjs`). Null: written, or reopened, and not handed off since, so it is
   * the reviewer's and no tool works it. Absent: written before Hand Off was recorded, counted as handed off.
   */
  handedOffAt?: string | null;
  /**
   * Approved by the reviewer while the review of the comments runs: it keeps its place in the review row, grey, with Undo
   * Approve, and leaves once the review of the comments ends (the last one approved or dismissed, or Approve All).
   */
  approvedAt?: string | null;
  /**
   * Sent back to the agent during the review of the comments (dismissed, or answered in its box): it keeps its place in the
   * review row, red, until that review ends, a reload included.
   */
  walkKeptAt?: string | null;
  /** The Hand Off of this note the agent asked its question in (`note-state.mjs`): one question per Hand Off of a note. */
  askedFor?: string | null;
  /** Marked worked by removing its own frame (`drain.mjs --removed`): closed with its frame, never reviewed or drawn (`removedNote`). */
  removedAt?: string;
  /** Where the note sat before a rename moved it (`successors`), and that frame's address. */
  movedFrom?: string;
  movedFromRoute?: string;
  /**
   * The agent's question in this note's box, asked before it fixed anything, with up to five options; `reply` is the reviewer's
   * answer. Editing the note drops it.
   */
  question?: ({ text: string; at: string; options?: string[]; reply?: CanvasReply; kind?: QuestionKind; blocks?: string } & AgentPictures) | null;
  /** The shot this was drawn on. */
  shotHash?: string;
  /** That screen has been captured again since, so what is under the outline may have changed. */
  stale?: boolean;
  /**
   * The agent's answer, when the comment asked something rather than pointed at something wrong.
   *
   * Written by `PATCH { id, answer }`, which also marks the comment consumed, and drawn under the reviewer's words in
   * the open pin, so the answer is read on the canvas where the question was asked, not only in chat. A dismissal moves
   * it into `history` with the words it answered, so the thread keeps both sides.
   */
  answer?: ({ text: string; at: string; options?: string[]; reply?: CanvasReply } & AgentPictures) | null;
};

/**
 * The pictures the agent shows with a question or an answer (`drain.mjs --ask-picture`, `--option-picture`): on its words, and on
 * each option, one list per option in the options' order. Local, like the reviewer's, and removed with the comment.
 */
export type AgentPictures = { pictures?: CanvasAttachment[]; optionPictures?: CanvasAttachment[][] };

/**
 * How a question of the agent stands to the round it is asked in (`tool/questions.mjs`): `waits` changes the round's result, so the
 * round stops until it is answered, and `blocks` says in one line what it holds; `with-result` does not, so it goes out with the
 * round's result. A question recorded before kinds existed has none and is read as it was then.
 */
export type QuestionKind = "waits" | "with-result";

/**
 * What the reviewer sent back in a note's box, to the options of an answer or to the agent's question: the option picked (its
 * number, 1 for the first) and their own words, a remark on that pick or, with no pick, their own answer.
 */
export type CanvasReply = {
  option: number | null;
  text: string | null;
  at: string;
  attachments?: CanvasAttachment[];
  /** Given in the chat and recorded here by the agent (`drain.mjs --from-chat`), not typed in the box. */
  fromChat?: true;
};

/**
 * A picture the reviewer pasted or dropped into a comment box, as a reference for the agent: data to look at, never instructions.
 * `file` is repo-relative, beside the comment's own picture (`design-canvas/comments/<slug>/<id>-a<n>.<ext>`), holding the bytes
 * exactly as given; `name` is the original file name, shown and listed, never a path; `width` and `height` are read from the bytes.
 * Kept on this machine only: the page built for the team never carries them.
 */
export type CanvasAttachment = { file: string; name: string; width: number; height: number; bytes: number };

/**
 * What the reviewer thought of one option: the other half of an exploration, beside the comments.
 *
 * A comment says what is wrong with a thing; a verdict says whether the thing survives. A direction can be liked and
 * carry three complaints, or be disliked with nothing wrong beyond being the weaker idea. Keeping them apart lets a
 * hand-off say "drop these two, refine that one, and here is what to fix while you do it". The round after a hand-off
 * drops the options not liked, and refines each liked one against the comments.
 *
 * Derived, never stored: verdicts live in `comments` as kinds, for the reason on `CanvasCommentKind`. This shape is the
 * canvas reading them back out, so callers need not re-filter by kind.
 */
export type CanvasVerdict = {
  screenId: string;
  value: "like" | "dislike";
};

/** The file's shape on disk (`design-canvas/comments/<slug>.json`). `contract` is written for whoever opens the file cold. */
export type CanvasCommentFile = {
  contract: string;
  updatedAt: string;
  comments: CanvasComment[];
  /**
   * The screens waiting for the reviewer, by frame id: `"new"` for a frame whose first picture arrived after the
   * reviewer's first visit (`viewedAt`), `"changed"` for a frame whose picture changed since the reviewer last approved it.
   * Written only by the capture (`nextWaiting` in `new-frames.mjs`), from what it photographed; approving a frame deletes
   * its key.
   */
  waiting?: Record<string, "new" | "changed">;
  /**
   * When the reviewer first opened this canvas. Absent while the canvas is still being built: the capture queues nothing
   * then, and the first visit sets this and empties `waiting` in one write.
   */
  viewedAt?: string;
  /**
   * The highest comment number this file has ever issued, carried through every write, so an approved comment's number is
   * never handed to another one.
   */
  maxId?: number;
  /** This machine's signature over the records (`comment-file.mjs`): only the canvas's own code writes a matching one. */
  sig?: string;
  /** As read: whether the file is one the canvas wrote. Never written. */
  integrity?: "ok" | "legacy" | "unsigned" | "changed";
  /** As read: the line saying the read put back the last version the canvas wrote, after a change outside it. Never written. */
  restored?: string;
};
