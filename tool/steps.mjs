/**
 * design-canvas — click steps: a screen says what a person does to the page before the shutter, and the capture and the
 * oracle's Open pass do exactly that, through this one module.
 *
 * A dialog opened by local state, a menu, a tab or a field with something typed in it has no URL, and a `?canvas=` pin needs
 * app code. So a screen may declare a short list of steps (`CanvasScreen.steps` in core/types.ts) and nothing in the app has
 * to know the canvas exists.
 *
 * Eight step types and no ninth. An unknown one throws, here, in the capture, the oracle and the preflight alike, before
 * anything is pressed. A step that silently did nothing would photograph the resting page under a label that claims a
 * dialog, and every claim written for the dialog would then fail for a reason nobody can see.
 *
 *   { click: "Adjust" }                        a control by its accessible name: button, link, tab, menu item, option,
 *                                              checkbox, radio or switch (`role` narrows it, `within` is a CSS scope,
 *                                              `nth` picks one of several, -1 is the last). Several matches without `nth` is an
 *                                              error: a step that picks "whichever came first" drifts the day a twin appears.
 *   { fill: "Guests", with: "12" }             a field by its label, placeholder or accessible name.
 *   { press: "Enter", on: "Guests" }           a key; `on` focuses a field first.
 *   { waitText: "Export Tasks" }               until the text is on the open surface: the dialog stack when anything is
 *   { waitText: "Ready", seconds: 40 }         open, else the page. The same scope the claims are read from (trap 24). 15
 *                                              seconds (25 as a frame's first step) unless `seconds` says, 300 at most.
 *   { closeWelcome: "Got it" }                 a first-run dialog: pressed if it is showing, skipped without a word if not,
 *   { closeWelcome: true }                     because it is a condition of the browser's storage and not of the design.
 *                                              `true` performs the click steps of design-canvas/dismiss.json.
 *   { hover: "Add Photo" }                     the pointer over a control, and left there: a hover state, a tooltip's trigger.
 *   { scroll: "css=[data-testid=list]" }       the target brought to the top of whatever scrolls around it, so a frame can show
 *   { scroll: "css=.table", to: 330 }          the part it is about. With `to`, the target is the scroller and is set to that
 *                                              many pixels from its own top.
 *   { waitFor: "css=#loaded", seconds: 60 }    until an element is showing (30 seconds unless `seconds` says, 300 at most): the
 *                                              wait for a thing that is not text, and the one a dev server's first compile needs.
 *
 * A target is a name or a selector. `click`, `fill`, `hover`, `scroll`, `waitFor` and `press.on` take either the exact
 * accessible name or `css=<selector>`, handed to Playwright's own CSS engine, so `css=[data-testid=new-task-cta]` and
 * `css=button:has-text("Save")` both work. `role` has nothing to narrow on a selector and is refused there; `within` and `nth` still apply. Any other Playwright engine
 * prefix (`text=`, `role=`, `xpath=`, `id=`, `data-testid=`, `internal:*=`), and a selector written without `css=`
 * (`[data-testid=go]`, `:has-text(`, `>> nth=1`), is refused by `parseSteps`, since it would be read as a name no control has. A step that never finds its target says how many matches the page had, hidden ones and why, and any
 * inside child frames.
 *
 * On a phone or tablet app (`parseSteps(steps, { backend: "device" })`, run by device-steps.mjs through an app driver) a target
 * is the exact accessible name or `tag=<id>`, the platform's test id, or, for a control with neither, where it sits:
 * `after=<name>` or `before=<name>`, the nearest nameless control after or before the node of that name (`nth` counts outward;
 * drivers/tree.mjs `isNearTarget`); `css=` and every other selector are refused there, and so
 * are `hover` (no pointer) and `scroll`'s `to` (no pixel offset). On the web `tag=` is refused with its `css=[data-testid=...]`
 * form, since a page has no other test id the steps could read.
 *
 * At most twelve steps: a longer list is a script, and a script belongs in the app as a pin or in a test. Main frame only, for
 * the reason the origins are main-frame only: the page the steps press is the page the picture is of.
 *
 * A step that cannot be done is a `StepError`, and it is final. The control is not there, two are, the text never came: the
 * declaration no longer describes the page (or the server was too slow to show it), and doing the same thing again with the
 * same patience finds the same nothing. The capture lists these apart from a frame that failed its claims, names the step, and
 * never runs them again.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { clickDismissals, watchDismissals, withDismissalsPaused } from "./browser-guards.mjs";

/** Every step type, in the order the docs list them. */
export const STEP_TYPES = ["click", "fill", "press", "waitText", "closeWelcome", "hover", "scroll", "waitFor"];

/** The keys each type takes besides its own. Anything else on a step is a typo the run refuses rather than ignores. */
const EXTRA_KEYS = {
  click: ["role", "within", "nth"],
  fill: ["with", "role", "within"],
  press: ["on"],
  waitText: ["seconds"],
  closeWelcome: [],
  hover: ["role", "within", "nth"],
  scroll: ["role", "within", "nth", "to"],
  waitFor: ["role", "within", "seconds"],
};

/** What `click` looks for when no role is named. */
export const CLICK_ROLES = ["button", "link", "tab", "menuitem", "option", "checkbox", "radio", "switch"];
/** What `fill` and `press.on` look for when no role is named, after label and placeholder. */
export const FIELD_ROLES = ["textbox", "searchbox", "combobox", "spinbutton"];

/** The longest list a screen may carry. */
export const MAX_STEPS = 12;

/** How long a control may take to appear (hydration, a dialog animating in) before the step is an error. */
const APPEAR_MS = 10_000;
/** How long a `waitText` may wait. */
const TEXT_MS = 15_000;
/**
 * The first step of a frame waits longer: 25 seconds for its control or its words, where later steps keep 10 and 15. The first
 * step is where a page still arriving shows: right after an edit, a dev server recompiles while several lanes ask for that page
 * at once, and a recompile can take over 15 seconds before the page hydrates. Waiting longer does not help a page that stopped
 * while it arrived, so the capture gives those a second pass alone instead (`captureOne`).
 */
export const FIRST_STEP_MS = 25_000;
/** How long a `closeWelcome` looks for something to close. A dialog that is not showing by then is not going to. */
const WELCOME_MS = 2_000;
/** How long a `waitFor` waits unless it says, and the most it may ask for. */
export const WAIT_FOR_SECONDS = 30;
export const WAIT_FOR_MAX_SECONDS = 300;

/** The prefix that makes a target a selector. */
const CSS = "css=";
export const isCssTarget = (name) => typeof name === "string" && name.startsWith(CSS);
const cssOf = (name) => name.slice(CSS.length).trim();
/**
 * A Playwright engine prefix other than `css=`: a target is looked up as an exact accessible name, so `text=Capture` would wait
 * for a control literally named "text=Capture" and never find one. Refused before anything runs.
 */
const OTHER_ENGINE = /^(text|role|xpath|id|data-testid|internal:[\w-]+)=/;
/** A device target by where a nameless control sits: `after=<name>` or `before=<name>` (drivers/tree.mjs `isNearTarget`). */
const NEAR = /^(after|before)=/;
/**
 * A selector written without `css=`, read the same way and refused the same way: one that opens with an attribute test
 * (`[data-testid=go]`), uses a Playwright pseudo-class (`:has-text(`), or chains an engine (`>> nth=1`). None of these is text a
 * control prints. A leading `#` is left alone, since a real name can start with one ("#general", "#1 Pick").
 */
const BARE_SELECTOR = /^\[[\w:-]+\s*[~|^$*]?=|:(?:has-text|has|text|text-is|text-matches|nth-match)\(|>>\s*[\w:-]+=/;

/** Where steps run: a browser page (`web`, the default) or an app on a phone or tablet through its driver (`device`). */
export const STEP_BACKENDS = ["web", "device"];
/** The target prefix for a test id on a device (drivers/tree.mjs reads it). */
export const TAG = "tag=";
export const isTagTarget = (name) => typeof name === "string" && name.startsWith(TAG);
/** The test id a selector names when it is only `[data-testid=<id>]`, for the fix a refusal offers; else a placeholder. */
const testIdIn = (selector) => /^(?:css=)?\s*\[\s*data-testid\s*=\s*["']?([^"'\]]+)["']?\s*\]\s*$/.exec(selector)?.[1] ?? "<id>";

/**
 * A step that could not be done. `kind` says why in one word: `missing` (nothing showing, or `nth` past the end), `ambiguous`
 * (several and no `nth`), `text` (a `waitText` that never came), `failed` (the browser refused the action itself). `step` is
 * its position, from 1. See the header: every one of them is final.
 */
/**
 * The canvas's own markup, never text on a screen: the marker comments a slot or a local line carries, and the slot's own name.
 * Written where JSX reads a comment as text (a closing slot line followed by a bare block comment, inside another element's
 * children), it prints on the page, in every option and in the real screen. A frame that shows one is a failed frame, whatever its
 * claims say.
 */
export const CANVAS_MARKERS = ["design-canvas:local", "design-canvas:bespoke", "design-canvas:handoff", "CanvasSlot"];

/**
 * The markers a page's text shows, in the order above; empty when none. `expect` is the frame's own claims: a word one of them
 * names is a word the declaration says the page shows (a page about this tool, a code viewer), so it is not counted.
 */
export const markersIn = (text, expect = []) => {
  const said = [].concat(expect ?? []).map(String);
  return CANVAS_MARKERS.filter((one) => String(text ?? "").includes(one) && !said.some((claim) => claim.includes(one)));
};

/** What to do about printed markup, said wherever it fails a frame. */
export const MARKER_REMEDY = "wrap a marker comment in JSX as {/* ... */}; a page that really shows these words names them in the frame's expect";

/** The claim a frame showing markers fails, naming the words, as the capture and the check both word it. */
export const markerClaim = (found) => `no canvas markup printed on the screen (it shows ${found.map((one) => `"${one}"`).join(", ")}: a marker comment written where JSX prints it as text; ${MARKER_REMEDY})`;

/* A slot's own lines, as an exploration places them: the import, the opening tag and the closing tag, each alone on its line with
   nothing after it but a marker comment that prints nothing (`{/* ... *\/}` in JSX, a line or block comment after the import). */
const SLOT_IMPORT = /^\s*import\s*\{\s*CanvasSlot\s*\}\s*from\s*["'][^"']*canvas-slot["'];?\s*(?:\/\/.*|\/\*.*\*\/)?\s*$/;
const SLOT_OPEN = /^\s*<CanvasSlot\b(.*)>\s*(?:\{\s*\/\*.*?\*\/\s*\})?\s*$/;
const SLOT_CLOSE = /^\s*<\/CanvasSlot>\s*(?:\{\s*\/\*.*?\*\/\s*\})?\s*$/;
const SLOT_NAME = /\bname\s*=\s*(?:"[^"]*"|'[^']*'|\{\s*(?:"[^"]*"|'[^']*'|`[^`]*`)\s*\})/;

/**
 * A file's text as every frame that asks for no option draws it: each line trimmed (the element between a slot's lines may sit one
 * step deeper), the slot's import and its closing line left out, and its opening line reduced to its props, which run on every
 * render whatever the address asks. Any other line stays as it is, one that mentions the slot included, and so does a slot line
 * followed by anything else (a bare comment after a tag is text the page prints).
 */
export function slotlessText(text) {
  const out = [];
  for (const line of String(text).split("\n")) {
    if (SLOT_IMPORT.test(line) || SLOT_CLOSE.test(line)) continue;
    const open = SLOT_OPEN.exec(line);
    if (open && !open[1].includes("<")) {
      const props = open[1].replace(SLOT_NAME, "").trim();
      if (props) out.push(`slot ${props}`);
      continue;
    }
    out.push(line.trim());
  }
  return out.join("\n");
}

export class StepError extends Error {
  constructor(message, { kind = "failed", step } = {}) {
    super(message);
    this.name = "StepError";
    this.kind = kind;
    this.step = step;
  }
}

/** Which step this is, in words: the thing a failure line starts with. */
export function describeStep(step) {
  const type = STEP_TYPES.find((one) => step && Object.prototype.hasOwnProperty.call(step, one));
  if (!type) return "unknown step";
  if (type === "fill") return `fill ${JSON.stringify(step.fill)} with ${JSON.stringify(step.with)}`;
  if (type === "press") return `press ${step.press}${step.on ? ` on ${JSON.stringify(step.on)}` : ""}`;
  if (type === "closeWelcome") return step.closeWelcome === true ? "closeWelcome (dismiss.json)" : `closeWelcome ${JSON.stringify(step.closeWelcome)}`;
  if (type === "scroll") return `scroll ${JSON.stringify(step.scroll)}${step.to !== undefined ? ` to ${step.to}` : ""}`;
  if (type === "waitFor") return `waitFor ${JSON.stringify(step.waitFor)}${step.seconds !== undefined ? ` for up to ${step.seconds}s` : ""}`;
  return `${type} ${JSON.stringify(step[type])}`;
}

/**
 * The step that brings a control into view before it is pressed: the same target found the same way as the press finds it (its
 * role, the element it sits within, and which of several matches), so a scroll never stops on a name several controls share.
 */
export function scrollStepFor(step) {
  const type = STEP_TYPES.find((one) => step && Object.prototype.hasOwnProperty.call(step, one));
  const out = { scroll: type ? step[type] : undefined };
  for (const key of ["role", "within", "nth"]) if (step?.[key] !== undefined) out[key] = step[key];
  return out;
}

/** The whole list in one line, for a log and for the preflight. */
export function describeSteps(steps) {
  return (steps ?? []).map(describeStep).join(", ");
}

const isName = (value) => typeof value === "string" && value.trim().length > 0;

/**
 * Validate a list of steps and return it, or throw with the position and the reason. Runs before a browser exists, so
 * a typo in the tenth step fails the run in milliseconds and not after nine presses.
 *
 * `options.backend` is where the steps will run, `web` (the default) or `device`; the options may also come second, with
 * `where` among them: `parseSteps(steps, { backend: "device", where: "orders" })`.
 */
export function parseSteps(steps, where = "a screen", options = {}) {
  if (where && typeof where === "object") {
    options = where;
    where = options.where ?? "a screen";
  }
  const backend = options?.backend ?? "web";
  if (!STEP_BACKENDS.includes(backend)) throw new Error(`parseSteps: backend is "web" or "device", not ${JSON.stringify(backend)}`);
  const device = backend === "device";
  if (steps === undefined || steps === null) return [];
  const fail = (at, message) => {
    throw new Error(`${where}: steps[${at}] ${message}`);
  };
  if (!Array.isArray(steps)) throw new Error(`${where}: steps must be a list of steps, got ${typeof steps}`);
  if (steps.length > MAX_STEPS)
    throw new Error(`${where}: ${steps.length} steps is a script, not a step list (at most ${MAX_STEPS}); pin the state in the app instead`);
  steps.forEach((step, at) => {
    if (!step || typeof step !== "object" || Array.isArray(step)) return fail(at, `is not an object like { click: "Name" }`);
    const present = Object.keys(step).filter((key) => STEP_TYPES.includes(key));
    if (present.length === 0) {
      const first = Object.keys(step)[0] ?? "(empty)";
      return fail(at, `has an unknown step type "${first}". The step types are: ${STEP_TYPES.join(", ")}`);
    }
    if (present.length > 1) return fail(at, `names ${present.join(" and ")}: one step does one thing`);
    const type = present[0];
    const allowed = new Set([type, ...EXTRA_KEYS[type]]);
    for (const key of Object.keys(step))
      if (!allowed.has(key)) return fail(at, `${type} does not take "${key}". It takes: ${[...allowed].join(", ")}`);
    if (type === "closeWelcome") {
      if (step.closeWelcome !== true && !isName(step.closeWelcome))
        return fail(at, `closeWelcome takes true (the dismiss.json clicks) or the exact name of the button`);
    } else if (!isName(step[type])) {
      return fail(at, `${type} needs the exact text to work with, as a non-empty string`);
    }
    if (type === "fill" && typeof step.with !== "string") return fail(at, `fill needs "with": the text to type`);
    if (device && type === "hover") return fail(at, `hover has no pointer to rest on a phone or tablet: show the state another way (a press, or a pinned state)`);
    if (device && type === "scroll" && step.to !== undefined)
      return fail(at, `scroll to a pixel offset has no meaning in an app on a phone or tablet: name the control to bring into view, { "scroll": "<its name>" }`);
    for (const named of [type === "closeWelcome" || type === "waitText" ? null : step[type], type === "press" ? step.on : null]) {
      if (!device && isCssTarget(named) && cssOf(named).length === 0) return fail(at, `${type} needs a selector after "css="`);
      if (device && isTagTarget(named) && named.slice(TAG.length).trim().length === 0) return fail(at, `${type} needs a test id after "tag="`);
    }
    for (const [field, named] of [
      [type, type === "waitText" || type === "press" ? null : step[type]],
      ["press.on", type === "press" ? step.on : null],
    ]) {
      if (!device && isTagTarget(named))
        return fail(at, `${field} "${named}" is a test id on a phone app, which a web page does not read: write it as "css=[data-testid=${named.slice(TAG.length).trim()}]"`);
      if (typeof named === "string" && NEAR.test(named)) {
        if (!device) return fail(at, `${field} "${named}" names a control by where it sits in a phone app's tree, which a web page does not have: write it as "css=<selector>"`);
        if (named.slice(named.indexOf("=") + 1).trim().length === 0) return fail(at, `${type} needs the name of the node it sits next to after "${named}"`);
        continue;
      }
      if (device && typeof named === "string" && (isCssTarget(named) || BARE_SELECTOR.test(named)))
        return fail(
          at,
          `${field} "${named}" is a ${isCssTarget(named) ? "CSS selector" : "selector"}, and an app on a phone or tablet has no CSS: ` +
            `name the control by its exact accessible name, or by its test id as "tag=${testIdIn(named)}"`,
        );
      if (typeof named === "string" && !isCssTarget(named) && BARE_SELECTOR.test(named))
        return fail(
          at,
          `${field} "${named}" is a selector without css=, so it would be read as a control's exact accessible name and never found. ` +
            `Write it as "css=<selector>" ("nth" picks the n-th match); to wait for words use { "waitText": "<the words>" }`,
        );
      const engine = typeof named === "string" ? named.match(OTHER_ENGINE) : null;
      /* On a phone or tablet, `text=<words>` is the control whose name holds those words (drivers/tree.mjs `isTextTarget`). */
      if (!engine || (device && engine[1] === "text" && named.slice(engine[0].length).trim())) continue;
      const words =
        engine[1] === "text" ? named.slice(engine[0].length).trim().replace(/^(["'])(.*)\1$/, "$2") || "the words" : "the words";
      const control = engine[1] === "text" ? words : "the control's name";
      return fail(
        at,
        `${field} "${named}" uses Playwright's ${engine[1]}= engine, which steps do not read: a target is a control's exact accessible name or ${device ? "tag=<id> (or text=<words of its name>)" : "css=<selector>"}. ` +
          `To wait for words use { "waitText": ${JSON.stringify(words)} }; for a control use { "waitFor": ${JSON.stringify(control)} }`,
      );
    }
    if (step.role !== undefined && !isName(step.role)) return fail(at, `role must be a role name like "button"`);
    if (step.role !== undefined && isCssTarget(step[type]))
      return fail(at, `${type} takes no role with a css= target: a role narrows a lookup by accessible name, and a selector has none to narrow`);
    if (step.role !== undefined && device && isTagTarget(step[type]))
      return fail(at, `${type} takes no role with a tag= target: a role narrows a lookup by accessible name, and a test id has none to narrow`);
    if (step.within !== undefined && !isName(step.within)) return fail(at, device ? `within must be the name or tag= of what holds the control` : `within must be a CSS selector`);
    if (device && step.within !== undefined && (isCssTarget(step.within) || BARE_SELECTOR.test(step.within)))
      return fail(at, `within "${step.within}" is a CSS selector, and an app on a phone or tablet has no CSS: name what holds the control, by its name or as tag=<id>`);
    if (step.on !== undefined && !isName(step.on)) return fail(at, `on must be the name of a field`);
    if (step.nth !== undefined && !(Number.isInteger(step.nth) && (step.nth >= 0 || step.nth === -1)))
      return fail(at, `nth counts from 0, and -1 is the last one`);
    if (step.seconds !== undefined && !(Number.isInteger(step.seconds) && step.seconds >= 1 && step.seconds <= WAIT_FOR_MAX_SECONDS))
      return fail(at, `seconds is how long to wait, a whole number from 1 to ${WAIT_FOR_MAX_SECONDS}`);
    if (step.to !== undefined && !(Number.isInteger(step.to) && step.to >= 0)) return fail(at, `to is a scroll position in pixels from the top, 0 or more`);
  });
  return steps;
}

/**
 * The open surface's text, run inside a page: the one reader the capture (`readPage`), the oracle (`readSurface`) and this
 * module share, so the three can never read different scopes (trap 24).
 *
 * Nothing open: the whole body, which already holds every portal (a menu opened on a plain page is in it).
 * A dialog open: the open dialog stack, never the page behind the scrim (trap 24), and the floating layers in front of it. A
 * menu, a select's list or a popover's wrapper is portalled to the body beside the dialog, not inside it, so the stack alone
 * would miss a menu opened over a dialog. Radix marks the dialog `aria-hidden` when a modal menu opens over it; that hidden
 * dialog is read with the layer in front of it; a non-modal one leaves the dialog in place and its menu outside the stack. Layers inside a dialog are already in its text and
 * are not read twice. A notification portalled beside the stack (a toast over a viewer) is read with it; whether it is on top
 * is the hit test's call.
 */
export const SURFACE_TEXT = (ask) => {
  const visible = (el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };
  const shown = (el) => el.getAttribute("aria-hidden") !== "true" && visible(el);
  /* A menu or a list counts only when it floats (fixed, or placed absolutely against the page, as a portal is): a list that
     is part of the page behind the dialog is still the page behind it. A Radix popper wrapper is fixed by construction. */
  const floats = (el) => {
    for (let at = el; at && at !== document.body; at = at.parentElement) {
      const position = getComputedStyle(at).position;
      if (position === "fixed") return true;
      /* Placed against the page itself: absolute with nothing positioned between it and the body (a portal's wrappers are
         plain boxes), so it sits over the page rather than inside a part of it. */
      if (position === "absolute") {
        for (let up = at.parentElement; up && up !== document.body; up = up.parentElement) if (getComputedStyle(up).position !== "static") return false;
        return true;
      }
    }
    return false;
  };
  const layersOver = (dialogs) => {
    const floating = Array.from(
      document.querySelectorAll('[data-radix-popper-content-wrapper],[role="menu"],[role="listbox"]'),
    ).filter((el) => shown(el) && floats(el) && !dialogs.some((dialog) => dialog.contains(el)));
    return floating.filter((el) => !floating.some((other) => other !== el && other.contains(el)));
  };
  /*
   * Notifications over an open surface: a toast or a live region a library portals to the body beside the dialog (Radix and
   * Chakra toasts are `role="status"`, react-toastify, Mantine and MUI alerts `role="alert"`, react-hot-toast and Headless UI
   * `aria-live`, sonner `[data-sonner-toaster]`). One counts only when it is pinned to the window (fixed itself or inside
   * something fixed, as a toast viewport is) or floats as a portal does, so an inline alert in the page behind stays behind.
   * Visibility is the box alone, not `aria-hidden`: a modal dialog hides every sibling it finds from assistive technology,
   * a toast region already mounted included, and the toast is still on screen. A one-pixel screen-reader announcement is not
   * something the frame shows. Whether a notification is on top or under the dialog is the hit test's verdict, as for any words.
   */
  const NOTICES = '[role="status"],[role="alert"],[aria-live="polite"],[aria-live="assertive"],[data-sonner-toaster],.Toastify__toast-container';
  const pinned = (el) => {
    for (let at = el; at && at !== document.body; at = at.parentElement) if (getComputedStyle(at).position === "fixed") return true;
    return false;
  };
  const noticesOver = (taken) => {
    const notices = Array.from(document.querySelectorAll(NOTICES)).filter((el) => {
      const box = el.getBoundingClientRect();
      return box.width > 1 && box.height > 1 && (pinned(el) || floats(el)) && !taken.some((root) => root.contains(el));
    });
    return notices.filter((el) => !notices.some((other) => other !== el && other.contains(el)));
  };
  const read = (els) => els.map((el) => el.innerText ?? "").join("\n");
  const stackOf = (roots) => ({ roots: [...roots, ...noticesOver(roots)], stack: true });
  const surface = () => {
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"],[role="alertdialog"]'));
    const open = dialogs.filter(shown);
    if (open.length > 0) return stackOf([...open, ...layersOver(open)]);
    /* The stack is empty only because a modal layer hid it: a modal Radix menu, list or popover marks every dialog under it
       `aria-hidden`. Those dialogs are still open and still the surface, with the layer in front of them, and the page behind
       is still not evidence. The body is the surface only when no dialog is on the page at all (or one is hidden with nothing
       floating over it). */
    const hidden = dialogs.filter((el) => el.getAttribute("aria-hidden") === "true" && visible(el));
    if (hidden.length > 0) {
      const layers = layersOver(hidden);
      if (layers.length > 0) return stackOf([...hidden, ...layers]);
    }
    return { roots: document.body ? [document.body] : [], stack: false };
  };
  const { roots, stack } = surface();
  const text = stack ? read(roots) : document.body?.innerText ?? "";
  if (!ask) return text;

  /*
   * Asked about claims (`{ claims, selector, wholePage, placeholders }`): which words, and whether the selector, are seen on top
   * where they are. Words in the page that another surface covers (a panel at a higher layer over an editor) are not seen.
   * The test is a hit test at the middle of each box the words or the element fill: what is on top there must be the
   * element, inside it, or around it. A layer that lets the page through does not cover (`seeThrough`); a box beside or below
   * the window counts as seen, and so do words found nowhere as text (a transform printed them). `wholePage` (a full-length
   * picture), a scroller's cut and a bar along the window's bottom: see `clippedOut` and `bottomBar`.
   */
  const asked = (ask.claims ?? []).filter((claim) => text.includes(claim));
  if (asked.length === 0 && !ask.selector) return { text, seen: [], covered: [], below: [], covers: {}, selector: null, selectorCover: null };
  /* A layer covers what is under it from this alpha up. */
  const COVERS = 0.5;
  /* The alpha of a computed colour, in any of the forms a browser writes it: `transparent`, `rgba(… , a)`, `hsla(…, a)`, and
     the slash forms `oklab(… / a)`, `oklch(… / a)`, `color(… / a)`, `lab(… / a)` (Tailwind's `bg-black/50`), a percent too. */
  const alphaOf = (colour) => {
    if (!colour || colour === "transparent") return 0;
    const found = /\/\s*([\d.]+)(%?)\s*\)\s*$/.exec(colour) ?? /^(?:rgba|hsla)\([^)]*,\s*([\d.]+)(%?)\s*\)\s*$/.exec(colour);
    return found ? Number(found[1]) / (found[2] ? 100 : 1) : 1;
  };
  /* How much a background image hides: a gradient by the mean alpha of its colours (a shimmer that peaks in the middle hides
     little; a fade to an opaque colour hides half or more); a picture or a pattern, everything. */
  const imageAlpha = (image) => {
    if (!image || image === "none") return 0;
    if (!/gradient\(/.test(image) || /url\(/.test(image)) return 1;
    const colours = image.match(/(?:rgba?|hsla?|oklab|oklch|lab|lch|color|hwb)\([^()]*\)|transparent/g) ?? [];
    return colours.length > 0 ? colours.reduce((sum, one) => sum + alphaOf(one), 0) / colours.length : 1;
  };
  /*
   * How much a vertical linear gradient hides at one height of its box (a scroll edge's fade: opaque at the top, clear lower
   * down): its stops' alphas, interpolated at the point, the stops spread evenly unless they name a percent. Null for any other
   * gradient (radial, slanted, several images), which `imageAlpha` judges whole.
   */
  const gradientAlphaAt = (el, image, y) => {
    const found = /^linear-gradient\((.*)\)$/.exec(String(image ?? "").trim());
    if (!found || /url\(/.test(image)) return null;
    const parts = found[1].split(/,(?![^()]*\))/).map((one) => one.trim());
    let downward = true;
    if (/^(to |[-\d.]+deg|[-\d.]+turn)/.test(parts[0])) {
      const way = parts.shift();
      if (/^to bottom$|^180deg$|^0\.5turn$/.test(way)) downward = true;
      else if (/^to top$|^0deg$|^360deg$/.test(way)) downward = false;
      else return null;
    }
    const stops = parts.map((part, at) => {
      const colour = /^(?:rgba?|hsla?|oklab|oklch|lab|lch|color|hwb)\([^()]*\)|^transparent|^#[0-9a-f]+|^[a-z]+/i.exec(part)?.[0] ?? "";
      const percent = /([\d.]+)%\s*$/.exec(part);
      return { alpha: alphaOf(colour), at: percent ? Number(percent[1]) / 100 : parts.length > 1 ? at / (parts.length - 1) : 0 };
    });
    if (stops.length < 2) return null;
    const box = el.getBoundingClientRect();
    if (!(box.height > 0)) return null;
    let t = Math.min(1, Math.max(0, (y - box.top) / box.height));
    if (!downward) t = 1 - t;
    for (let one = 1; one < stops.length; one += 1) {
      const a = stops[one - 1];
      const b = stops[one];
      if (t <= b.at || one === stops.length - 1) {
        const span = b.at - a.at;
        const k = span > 0 ? Math.min(1, Math.max(0, (t - a.at) / span)) : 1;
        return a.alpha + (b.alpha - a.alpha) * k;
      }
    }
    return stops.at(-1).alpha;
  };
  /* A canvas or a picture drawn over the page that ignores the pointer (particles, confetti, connector lines): decoration, read
     before the hit test makes every element take the pointer. */
  const decorative = new Set([...document.querySelectorAll("canvas, svg")].filter((el) => getComputedStyle(el).pointerEvents === "none"));
  /*
   * A layer that does not hide what is under it: nothing painted (fully transparent, an empty clear wrapper), or painted below
   * half strength where the words are (an opacity on it or around it, a colour that lets the page through, as a loading shimmer
   * over a field does, or a scroll edge's fade, whose gradient is read at the words' height), or a decorative canvas or picture.
   * A layer that blurs what is behind it (`backdrop-filter`) is the same soft edge when it holds nothing of its own (no words, no
   * control): the words still show, softened; one that holds content (a frosted sheet or bar) covers. A layer at half strength or
   * more where the words are covers.
   */
  const seeThrough = (el, point = null) => {
    let opacity = 1;
    for (let at = el; at && at.nodeType === 1; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity);
    if (opacity < COVERS || decorative.has(el)) return true;
    const style = getComputedStyle(el);
    if (/^(IMG|VIDEO|CANVAS|IFRAME|INPUT|TEXTAREA|SELECT|BUTTON|OBJECT|EMBED|svg)$/i.test(el.tagName)) return false;
    if ([...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())) return false;
    const atPoint = point ? gradientAlphaAt(el, style.backgroundImage, point.y) : null;
    const paint = Math.max(alphaOf(style.backgroundColor), atPoint ?? imageAlpha(style.backgroundImage)) * opacity;
    if (style.backdropFilter && style.backdropFilter !== "none") {
      const holds = (el.innerText ?? "").trim() !== "" || el.querySelector("a, button, input, textarea, select, img, video, canvas, svg, [role=button], [role=link]");
      return !holds && paint < COVERS;
    }
    if (paint >= COVERS) return false;
    if (paint > 0) return true;
    if (style.boxShadow !== "none") return false;
    return !["Top", "Right", "Bottom", "Left"].some((side) => parseFloat(style[`border${side}Width`]) > 0 && alphaOf(style[`border${side}Color`]) > 0);
  };
  /*
   * A loading placeholder laid inside the claimed element's own small box (a skeleton drawn in a field's place while it is
   * written): the element's own state, never a cover. Only a placeholder (`ask.placeholders`, the marks the capture waits
   * out): an opaque layer of any other kind in the same box (a "Sold" overlay on a price) covers.
   */
  const ownDecoration = (hit, owner, rect) => {
    const wrapper = hit.parentElement;
    if (!ask.placeholders || !wrapper || wrapper === document.body || wrapper === document.documentElement || !wrapper.contains(owner)) return false;
    if (wrapper.getBoundingClientRect().height > Math.max(rect.height * 4, 160)) return false;
    try {
      return Boolean(hit.closest(ask.placeholders)) || Boolean(hit.querySelector(ask.placeholders));
    } catch {
      return false;
    }
  };
  /* Every element takes part in the hit test while it runs, so a layer that ignores the pointer still covers what it covers. */
  const hitTest = (test) => {
    const style = document.createElement("style");
    style.textContent = "* { pointer-events: auto !important; }";
    document.documentElement.appendChild(style);
    try {
      return test();
    } finally {
      style.remove();
    }
  };
  /*
   * A bar along the bottom of the window or of the sheet it sits in, as a phone's action bar is: a strip no taller than four
   * tenths of the window, in its lower half (a table's sticky header is not one), whose bottom is at the bottom of the window
   * or of the box it is placed in (a home-indicator inset allowed), the strip itself or what holds it placed over the page (fixed, sticky or absolute: a static bar inside a fixed,
   * clear wrapper counts), and holding none of the words. A full-length picture lays the page out at its full height (the
   * window grown, or the page captured beyond it), where such a bar sits at the page's end, so it covers nothing above it
   * there (`wholePage`); on a first-screen picture what it covers is below the first screen, which says so rather than
   * "under another surface".
   */
  const INSET = 36;
  const bottomBar = (el, owner) => {
    let strip = null;
    for (let at = el; at && at.nodeType === 1 && at !== document.body && at !== document.documentElement; at = at.parentElement) {
      if (at.contains(owner)) return false;
      const position = getComputedStyle(at).position;
      const box = at.getBoundingClientRect();
      const holder = position === "sticky" ? at.parentElement : position === "absolute" ? at.offsetParent : null;
      const placedIn = Math.min(innerHeight, holder?.getBoundingClientRect().bottom ?? innerHeight);
      if (!strip && box.height > 0 && box.height <= innerHeight * 0.4 && box.top >= innerHeight * 0.5 && box.bottom >= placedIn - INSET) strip = at;
      if (position === "fixed" || position === "sticky" || position === "absolute") return strip ?? false;
    }
    return false;
  };
  /*
   * Words a scroller around them has cut out of its view. Cut at its bottom: what the scroller has below its fold (a page that
   * scrolls inside its window above a static action bar), which a full-length picture shows (the window grows until the
   * scroller holds them) and a first-screen picture does not ("bottom"). Cut at another side (a carousel's next card): out of
   * view as words beside the window are, which count as seen (true).
   */
  const clippedOut = (x, y, owner) => {
    for (let at = owner.parentElement; at && at !== document.body && at !== document.documentElement; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (!/(auto|scroll|hidden|clip)/.test(`${style.overflowX} ${style.overflowY}`)) continue;
      const box = at.getBoundingClientRect();
      if (y >= box.bottom && x >= box.left && x < box.right && /(auto|scroll)/.test(style.overflowY)) return { bottom: box.bottom, x };
      if (x < box.left || x >= box.right || y < box.top || y >= box.bottom) return true;
    }
    return false;
  };
  /* What covered the words last, as the miss line names it: the tag, its test id or classes, its position and where it is. */
  let cover = null;
  const describe = (el) => {
    const box = el.getBoundingClientRect();
    const id = el.getAttribute("data-testid") ? `[data-testid="${el.getAttribute("data-testid")}"]` : el.id ? `#${el.id}` : [...el.classList].slice(0, 2).map((one) => `.${one}`).join("");
    return `${el.tagName.toLowerCase()}${id}, ${getComputedStyle(el).position}, at y ${Math.round(box.top)}-${Math.round(box.bottom)}`;
  };
  /* true seen, false covered, "below" under a bottom bar of a first-screen picture, null no box to test. */
  const seenAt = (rect, owner) => {
    if (!(rect.width > 0 && rect.height > 0)) return null;
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    /* A scroller's cut first, wherever the words sit below it (just under its fold, or a thousand pixels lower): one verdict. */
    const clipped = clippedOut(x, y, owner);
    if (clipped === true || (clipped && ask.wholePage)) return true;
    if (clipped) {
      /* What shows just under the scroller instead, a static action bar most often, is what the miss line names. */
      const there = clipped.bottom < innerHeight ? document.elementsFromPoint(Math.min(Math.max(clipped.x, 0), innerWidth - 1), clipped.bottom + 1).find((one) => !seeThrough(one)) : null;
      cover = there ? describe(there) : null;
      return "below";
    }
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return true;
    for (const hit of document.elementsFromPoint(x, y)) {
      if (hit === owner || owner.contains(hit) || hit.contains(owner)) return true;
      if (seeThrough(hit, { x, y }) || ownDecoration(hit, owner, rect)) continue;
      const bar = bottomBar(hit, owner);
      if (bar) {
        if (ask.wholePage) continue;
        cover = describe(bar);
        return "below";
      }
      let layer = hit;
      for (let at = hit; at && at !== document.body; at = at.parentElement)
        if (/^(fixed|sticky|absolute)$/.test(getComputedStyle(at).position)) {
          layer = at;
          break;
        }
      cover = describe(layer);
      return false;
    }
    return true;
  };
  const verdictOf = (verdicts) => {
    const tested = verdicts.filter((one) => one !== null);
    if (tested.length === 0 || tested.includes(true)) return "seen";
    return tested.includes("below") ? "below" : "covered";
  };
  /* Where the words are, as text ranges: the text of each root with its spacing taken out, so words split across nodes match.
     Each root is flattened once per read, whatever the number of claims. */
  const flattened = new Map();
  const flatOf = (root) => {
    if (flattened.has(root)) return flattened.get(root);
    const nodes = [];
    const parts = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(node.parentElement?.tagName ?? "") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.textContent;
      for (let at = 0; at < value.length; at += 1) {
        const char = value[at];
        if (char === " " || char === "\n" || char === "\t" || char === "\r" || /\s/.test(char)) continue;
        parts.push(char);
        nodes.push(node, at);
      }
    }
    const made = { flat: parts.join(""), nodes };
    flattened.set(root, made);
    return made;
  };
  const rangesOf = (claim, root) => {
    const want = claim.replace(/\s+/g, "");
    if (!want) return [];
    const { flat, nodes: pairs } = flatOf(root);
    const nodes = { at: (index) => [pairs[index * 2], pairs[index * 2 + 1]] };
    const ranges = [];
    for (let from = flat.indexOf(want); from >= 0 && ranges.length < 20; from = flat.indexOf(want, from + 1)) {
      const range = document.createRange();
      const [startNode, startAt] = nodes.at(from);
      const [endNode, endAt] = nodes.at(from + want.length - 1);
      range.setStart(startNode, startAt);
      range.setEnd(endNode, endAt + 1);
      ranges.push(range);
    }
    return ranges;
  };
  const wordsSeen = (claim) => {
    const boxes = [];
    for (const root of roots)
      for (const range of rangesOf(claim, root)) {
        const owner = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
        for (const rect of range.getClientRects()) boxes.push([rect, owner]);
      }
    return verdictOf(boxes.map(([rect, owner]) => seenAt(rect, owner)));
  };
  const selectorSeen = (selector) => {
    let found;
    try {
      found = [...document.querySelectorAll(selector)];
    } catch {
      return null;
    }
    /* Behind an open dialog the page is not the surface: an element there keeps the plain presence test. */
    const mine = stack ? found.filter((el) => roots.some((root) => root.contains(el))) : found;
    if (found.length > 0 && mine.length === 0) return null;
    const verdicts = mine.flatMap((el) => [...el.getClientRects()].map((rect) => seenAt(rect, el))).filter((one) => one !== null);
    return verdicts.length === 0 ? null : verdictOf(verdicts) === "seen";
  };
  return hitTest(() => {
    const covers = {};
    const verdicts = new Map(
      asked.map((claim) => {
        cover = null;
        const verdict = wordsSeen(claim);
        if (verdict !== "seen" && cover) covers[claim] = cover;
        return [claim, verdict];
      }),
    );
    const having = (kind) => [...verdicts].filter(([, verdict]) => verdict === kind).map(([claim]) => claim);
    cover = null;
    const selector = ask.selector ? selectorSeen(ask.selector) : null;
    return { text, seen: having("seen"), covered: having("covered"), below: having("below"), covers, selector, selectorCover: selector === false ? cover : null };
  });
};

/**
 * The claims of a frame as the capture, the preflight's live pass and the check all read them (`SURFACE_TEXT` asked): the
 * open surface's text across every frame of the page, the words seen on top, the words there but covered, the words a bar
 * fixed to the window's bottom hides on a first-screen picture (`below`), and the selector: true when it matches and is seen,
 * false when it matches nothing or only covered elements, null when there is none. `wholePage`: the picture is the full
 * length, laid out at its full height, where such a bar sits at the page's end and covers nothing above it.
 */
export async function readClaims(page, { claims = [], selector = null, wholePage = false } = {}) {
  let text = "";
  const seen = new Set();
  const covered = new Set();
  const below = new Set();
  const covers = new Map();
  let selectorSeen = null;
  let selectorCover = null;
  for (const frame of page.frames()) {
    const one = await frame.evaluate(SURFACE_TEXT, { claims, selector, wholePage, placeholders: PLACEHOLDERS }).catch(() => null);
    if (!one) continue;
    text += `${one.text}\n`;
    for (const claim of one.seen) seen.add(claim);
    for (const claim of one.covered) covered.add(claim);
    for (const claim of one.below) below.add(claim);
    for (const [claim, what] of Object.entries(one.covers ?? {})) if (!covers.has(claim)) covers.set(claim, what);
    if (selector && one.selector === true) selectorSeen = true;
    else if (selector && one.selector === false && selectorSeen === null) {
      selectorSeen = false;
      selectorCover = one.selectorCover ?? null;
    }
  }
  for (const claim of seen) {
    covered.delete(claim);
    below.delete(claim);
  }
  for (const claim of below) covered.delete(claim);
  let selectorState = null;
  if (selector) {
    let present = false;
    for (const frame of page.frames()) if (await frame.$(selector).then(Boolean, () => false)) present = true;
    selectorState = present && selectorSeen !== false;
  }
  return { text, seen, covered, below, covers, selector: selectorState, selectorCover, met: claims.every((claim) => seen.has(claim)) && selectorState !== false };
}

/**
 * Why a claim on the page is not seen, in the words every tool's miss line uses, naming what is on top of it; null when it is
 * seen or not there.
 */
export const unseenWhy = (read, claim) => {
  const what = read.covers?.get(claim) ? ` (${read.covers.get(claim)})` : "";
  if (read.below?.has(claim)) return `below the first screen of a first-screen picture, under a bar along the bottom${what}`;
  return read.covered?.has(claim) ? `under another surface${what}` : null;
};

/* ------------------------------------------------------------------ the wait for claims */

/** How long the claims may take once a page has settled: the capture's budget (`CLAIM_BUDGET_MS` in capture.mjs). */
export const CLAIM_BUDGET_MS = 25_000;
/**
 * The longest a replay may go on pressing before the claims are read anyway. Its own waits are bounded (twelve seconds for the
 * page, then up to fifteen for each step's control, twelve steps at most), so this only stops a page that hangs.
 */
export const PRESSING_CAP_MS = 240_000;
/** The frame's own rules a report has no request for yet (`hits` by operation or address). */
export const unaskedRules = (report, rules) => rules.filter((rule) => !(report?.hits?.[rule.op] > 0));
/** Whether a hold rule was asked for: the page is a loading frame by declaration, and its placeholders are its picture. */
export const holdAsked = (report, rules) => rules.some((rule) => rule.kind === "hold" && report?.hits?.[rule.op] > 0);
/**
 * When the wait for claims stops: one claim budget after the page last moved on (the replay's last press, or the start), and
 * a second while placeholders still show, as the capture waits out placeholders before its claims. An app that retries a
 * failed read shows its error line only after the retries, and those can outlast one budget.
 */
export const claimDeadline = ({ settledAt, placeholders = 0 }) => settledAt + (placeholders > 0 ? 2 : 1) * CLAIM_BUDGET_MS;

/**
 * The wait for a frame's claims, shared by the preflight's live pass and the check's Open visit, as the capture waits: until
 * every claim is seen on top, the selector too, and every one of the frame's own rules was asked for (a page whose loading line
 * is in its HTML shows it before its code sends the read), all on the claim budget (`claimDeadline`). `unasked()` lists the
 * rules not yet asked for, `holding()` says a hold rule was hit (placeholders are then the picture), `pressing()` that a replay
 * is still pressing (the budget starts after it), and `tick()` runs between reads (a dismissal). `screen`: whether the
 * picture is full length is decided from it on each read, by the capture's rule (`decideWholePage`), as the page arrives.
 * Resolves to the last read.
 */
export async function waitForClaims(page, { claims = [], selector = null, screen = null, unasked = async () => [], holding = async () => false, pressing = async () => false, tick = async () => {} } = {}) {
  const started = Date.now();
  let settledAt = started;
  const placeholders = async () => {
    let count = 0;
    for (const frame of page.frames()) count += await frame.evaluate((marks) => document.querySelectorAll(marks).length, PLACEHOLDERS).catch(() => 0);
    return count;
  };
  const readNow = async () => readClaims(page, { claims, selector, wholePage: await decideWholePage(page, screen) });
  let read = await readNow();
  for (;;) {
    const busy = await pressing();
    if (!busy && read.met && (await unasked()).length === 0) return read;
    const now = Date.now();
    if (busy) settledAt = now;
    const shown = (await holding()) ? 0 : await placeholders();
    if (now >= claimDeadline({ settledAt, placeholders: shown }) || now - started >= PRESSING_CAP_MS) return read;
    await page.waitForTimeout(500);
    await tick();
    read = await readNow();
  }
}

/**
 * A loading placeholder, the marks the capture waits out before it reads claims (`countSkeletons` in capture.mjs): the usual
 * marks, and any class or data attribute that names a skeleton. The check's Open visit waits on the same ones.
 */
export const PLACEHOLDERS = '[aria-busy="true"],[data-loading="true"],[data-skeleton],[data-skeleton-veil],.animate-pulse,[class*="skeleton" i]';

/* ------------------------------------------------------------------ a full-length picture or one screen (`wholePage`) */

/**
 * One viewport is the picture. A page is photographed whole only when its frame asks (`fullPage: true`) and it is taller than
 * its viewport by more than this; a frame with a dialog, sheet, menu or popover open is one viewport whatever it asks, because
 * the surface is the subject and the page behind it is not.
 */
export const LONG_PAGE_SLACK = 1.1;
/**
 * How far below one screen the deepest visible leaf must reach for the page to have content there: a few pixels, a border or a
 * rounding apart. The slack above is for the page's length, never for its content: a phone page 26% longer than its screen whose
 * last card's words end 83 px below the fold (under the 84 px a 10% slack asks on an 844 px screen) was photographed as one screen
 * with that card cut off.
 */
export const CONTENT_BELOW_PX = 8;
/** Whether content reaching `bottom` (CSS px from the page's top) lies below a screen `vh` tall. */
export const contentBelow = (bottom, vh) => bottom > vh + CONTENT_BELOW_PX;
/** What counts as an open surface for that rule: anything a person sees floating over the page. */
export const OPEN_SURFACE =
  '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper],[vaul-drawer],[data-vaul-drawer]';

/**
 * How long the page is, run inside it (`{ vh, surface }`): what the window scrolls (`doc`), what the page's main inner scroller
 * hides (`inner`: one at least half the viewport tall and not inside something fixed, which a grown window would not open;
 * `innerPinned` says one was left out for that), whether a surface is open, and how far down its deepest visible leaf
 * reaches (`contentBottom`: containers stretch with the window and prove nothing).
 */
export const PAGE_LENGTH = ({ vh, surface }) => {
  const pinned = (node) => {
    for (let at = node; at && at !== document.documentElement; at = at.parentElement) if (getComputedStyle(at).position === "fixed") return true;
    return false;
  };
  let inner = 0;
  let innerPinned = false;
  for (const node of document.querySelectorAll("*")) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow !== "auto" && overflow !== "scroll") continue;
    if (node.clientHeight < vh * 0.5) continue;
    const over = node.scrollHeight - node.clientHeight;
    if (over <= inner) continue;
    if (pinned(node)) {
      innerPinned = true;
      continue;
    }
    inner = over;
  }
  const surfaceOpen = [...document.querySelectorAll(surface)].some((node) => {
    const box = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
  });
  let contentBottom = 0;
  for (const el of document.body?.querySelectorAll("*") ?? []) {
    if (el.children.length > 0 && !/^(IMG|VIDEO|CANVAS|SVG)$/.test(el.tagName)) continue;
    const box = el.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) continue;
    contentBottom = Math.max(contentBottom, box.bottom + window.scrollY);
  }
  return { doc: document.documentElement.scrollHeight, inner, innerPinned, surfaceOpen, contentBottom };
};

/** The page's length (`PAGE_LENGTH`) at a viewport `vh` tall, or null when the page cannot be read. */
export const measurePage = (page, vh) => page.evaluate(PAGE_LENGTH, { vh, surface: OPEN_SURFACE }).catch(() => null);

/**
 * Whether a frame's picture is its full length, the one rule the capture photographs by and the preflight and the check read
 * claims by: the frame asks for it, no surface is open, the page is taller than its viewport by more than the slack, and it
 * has content below one screen (`contentBelow`).
 */
export const wholePageOf = (screen, length, vh) =>
  screen?.fullPage === true &&
  Boolean(length) &&
  !length.surfaceOpen &&
  Math.max(length.doc, vh + length.inner) > vh * LONG_PAGE_SLACK &&
  contentBelow(length.contentBottom, vh);

/** The same, measured on the page now at the viewport it is laid out at. */
export async function decideWholePage(page, screen) {
  if (screen?.fullPage !== true) return false;
  const vh = page.viewportSize()?.height ?? 0;
  return vh > 0 && wholePageOf(screen, await measurePage(page, vh), vh);
}

/* ------------------------------------------------------------------ a state that lasts a moment (`fleeting`) */

/**
 * Why a screen's `fleeting` cannot stand, or null. A fleeting frame's state lasts a moment after its last step (a "Copied" check
 * that turns back after a second or two), so it needs steps whose end is that moment.
 */
export function fleetingProblem(screen) {
  if (screen?.fleeting === undefined || screen.fleeting === false) return null;
  if (screen.fleeting !== true) return `${screen.id}: fleeting is true or left out`;
  if (!screen.steps?.length) return `${screen.id}: fleeting holds the moment right after the last step, and this frame has no steps: drop it, or add the steps that reach that moment`;
  return null;
}

/**
 * Put on a fleeting frame's page before its own scripts (`addInitScript`): every timer the page sets remembers the era it was
 * set in and fires only in that era. `holdMoment` starts a new era, so whatever the page had scheduled until then (the timer
 * that turns a confirmation back) never fires, while what it schedules afterwards runs as usual. The page is the frame's own and
 * is closed after it, so no other frame inherits the hold.
 */
export const TIMER_ERAS = () => {
  if (window.__canvasTimerEra !== undefined) return;
  window.__canvasTimerEra = 0;
  for (const name of ["setTimeout", "setInterval"]) {
    const real = window[name];
    window[name] = (handler, ...rest) => {
      if (typeof handler !== "function") return real.call(window, handler, ...rest);
      const era = window.__canvasTimerEra;
      return real.call(window, (...args) => (window.__canvasTimerEra === era ? handler(...args) : undefined), ...rest);
    };
  }
};

/** A new era in every frame of the page: the page's timers set until now never fire. */
export async function holdMoment(page) {
  for (const frame of page.frames()) await frame.evaluate(() => window.__canvasTimerEra !== undefined && (window.__canvasTimerEra += 1)).catch(() => undefined);
}

/** How long a fleeting frame's claims may take to show after its last step. */
export const MOMENT_MS = 10_000;

/**
 * Right after a fleeting frame's last step: as soon as its claims show on the open surface (and its `expectSelector`, when it
 * names one), the moment is held (`holdMoment`), before any other wait could outlast it. True when the claims showed in time;
 * when they never do, nothing is held.
 */
export async function catchMoment(page, screen, { ms = MOMENT_MS } = {}) {
  const wanted = screen.expect ?? [];
  const until = Date.now() + ms;
  const wholePage = await decideWholePage(page, screen);
  for (;;) {
    const shown = (await readClaims(page, { claims: wanted, selector: screen.expectSelector ?? null, wholePage })).met;
    /* Held only once the claims show: a hold before them would stop the very timer that brings them. */
    if (shown) await holdMoment(page);
    if (shown || Date.now() >= until) return shown;
    await page.waitForTimeout(50);
  }
}

/** The text a claim is read from, as this module needs it: `SURFACE_TEXT` across every same-origin frame. */
export async function readSurfaceText(page) {
  let text = "";
  for (const frame of page.frames())
    text += `${await frame
      .evaluate(SURFACE_TEXT)
      .catch(() => "")}\n`;
  return text;
}

/** The scope a step looks inside: the page, or the first element matching `within`. */
const scopeOf = (page, step) => (step.within ? page.locator(step.within).first() : page);

/** Every visible locator the candidates resolve to, in document order per candidate. */
async function visibleOf(locators) {
  const found = [];
  for (const locator of locators) {
    const count = await locator.count().catch(() => 0);
    for (let at = 0; at < count; at += 1) {
      const one = locator.nth(at);
      if (await one.isVisible().catch(() => false)) found.push(one);
    }
  }
  return found;
}

/** Poll until `find` yields something, or until the time is up (then the last answer, which may be empty). */
async function until(page, find, ms, giveUp = null) {
  const started = Date.now();
  const limit = started + ms;
  let askedAt = started;
  for (;;) {
    const found = await find();
    if (found.length > 0 || Date.now() >= limit) return found;
    /* Asked about once a second whether waiting on is futile (`stillness`); a reason ends the wait with nothing found. */
    if (giveUp && Date.now() - askedAt >= 1000) {
      askedAt = Date.now();
      const reason = await giveUp({ waitedMs: askedAt - started, remainingMs: limit - askedAt }).catch(() => null);
      if (reason) return Object.assign([], { gaveUp: { reason, afterMs: askedAt - started } });
    }
    await page.waitForTimeout(250);
  }
}

/**
 * How long a page has been completely still, for a wait that may end early: the page-side half (`WATCH_STILL`, an init script added
 * before the page's own scripts) stamps every change to the document and keeps the one-shot timers still to fire; `stillness(page)`
 * adds what the page's network does (requests started, pending, finished; an open websocket and its frames, a dev server's own
 * hot-reload socket aside, `ignoreSockets`). `stillFor(remainingMs)`
 * is how many milliseconds nothing of it happened, 0 while a request or a socket is open, or while a timer is due to fire before
 * the wait would end (a page that shows its control after a delay of its own is waiting, not stuck), and none of it while the page
 * works (`watchWork`: its main thread and its workers use processor time over the allowance). An interval or an animation frame
 * loop that changes nothing and costs next to nothing counts as still.
 */
export const WATCH_STILL = () => {
  if (window.__canvasStill) return;
  /* Real time, never the page's: the page's clock may stand still while it is read (`FREEZE_TIME` in shoot.mjs). */
  const realNow = () => (window.__canvasRealDateNow ? window.__canvasRealDateNow() : Date.now());
  const still = { changedAt: realNow(), timers: new Map() };
  window.__canvasStill = still;
  const watch = () => new MutationObserver(() => (still.changedAt = realNow())).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  watch();
  const realSet = window.setTimeout.bind(window);
  const realClear = window.clearTimeout.bind(window);
  window.setTimeout = (handler, ms, ...rest) => {
    const due = realNow() + Math.max(0, Number(ms) || 0);
    const id = realSet(
      typeof handler === "function"
        ? (...args) => {
            still.timers.delete(id);
            return handler(...args);
          }
        : handler,
      ms,
      ...rest,
    );
    still.timers.set(id, due);
    return id;
  };
  window.clearTimeout = (id) => {
    still.timers.delete(id);
    return realClear(id);
  };
  still.read = (remainingMs) => {
    const now = realNow();
    let dueSoon = false;
    for (const [id, due] of still.timers) {
      /* A string handler's timer is never told it fired: forgotten once it is due. */
      if (due < now - 1000) still.timers.delete(id);
      else if (due <= now + remainingMs) dueSoon = true;
    }
    return { quietMs: now - still.changedAt, dueSoon };
  };
};

/**
 * Work the page does, by the browser's own counters, so a page that computes (preparing a model in chunks, or in a worker) is never
 * taken for a still one. The main thread: the CDP `TaskDuration` counter (every task the thread ran: script, style, layout, paint).
 * Each dedicated worker the page starts (auto-attached to its CDP session) and each shared worker of its browser context: the V8
 * sampling profiler, its samples that are not idle. A target that does not answer within `ANSWER_MS` is busy: an idle thread answers
 * at once. Service workers are left out: their work is not the page's own, and an idle one costs nothing anyway.
 * `sample()` is the milliseconds of work since the last call (null on the first, which sets the baseline), Infinity when a target
 * did not answer.
 */
const ANSWER_MS = 1_500;
const PROFILE_US = 50_000;
const answered = (promise) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(undefined), ANSWER_MS))]);
/** One CDP session of the browser per browser, for shared workers, which no page session attaches. */
const browserSessions = new WeakMap();
/** Messages to child targets of a session attached without flattening: `send(sessionId, method, params)`. */
function relayOf(cdp) {
  let next = 1;
  const waiting = new Map();
  cdp.on("Target.receivedMessageFromTarget", ({ message }) => {
    let parsed = null;
    try {
      parsed = JSON.parse(message);
    } catch {
      return;
    }
    if (parsed?.id && waiting.has(parsed.id)) {
      waiting.get(parsed.id)(parsed);
      waiting.delete(parsed.id);
    }
  });
  return (sessionId, method, params = {}) =>
    answered(
      new Promise((resolve) => {
        const id = next++;
        waiting.set(id, resolve);
        cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method, params }) }).catch(() => resolve({ error: "gone" }));
      }),
    );
}
/** The milliseconds of a profile's samples that are not idle. */
const profiledMs = (profile) => {
  const idle = new Set((profile?.nodes ?? []).filter((node) => ["(idle)", "(root)"].includes(node.callFrame?.functionName)).map((node) => node.id));
  let us = 0;
  (profile?.samples ?? []).forEach((node, at) => {
    if (!idle.has(node)) us += profile.timeDeltas?.[at + 1] ?? 0;
  });
  return us / 1000;
};
function watchWork(page) {
  const workers = new Map();
  let cdp = null;
  let main = null;
  const addWorker = (key, send) => {
    if (workers.has(key)) return;
    const worker = { send, started: false };
    workers.set(key, worker);
  };
  const ready = (async () => {
    cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const toChild = relayOf(cdp);
    cdp.on("Target.attachedToTarget", ({ sessionId, targetInfo }) => {
      if (targetInfo.type === "worker") addWorker(targetInfo.targetId, (method, params) => toChild(sessionId, method, params));
    });
    cdp.on("Target.detachedFromTarget", ({ targetId }) => workers.delete(targetId));
    await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: false });
    return cdp.send("Target.getTargetInfo").then((info) => info.targetInfo.browserContextId);
  })().catch(() => null);
  /** The shared workers of this page's browser context, attached from the browser once each. */
  const sharedWorkers = async (contextId) => {
    const browser = page.context().browser();
    if (!browser || !contextId) return;
    if (!browserSessions.has(browser)) browserSessions.set(browser, browser.newBrowserCDPSession().then((session) => ({ session, send: relayOf(session) })));
    const { session, send } = await browserSessions.get(browser);
    const targets = (await answered(session.send("Target.getTargets")))?.targetInfos ?? [];
    for (const target of targets.filter((one) => one.type === "shared_worker" && one.browserContextId === contextId && !workers.has(one.targetId))) {
      const attached = await answered(session.send("Target.attachToTarget", { targetId: target.targetId, flatten: false }));
      addWorker(target.targetId, attached?.sessionId ? (method, params) => send(attached.sessionId, method, params) : async () => undefined);
    }
  };
  return {
    async sample() {
      const contextId = await ready;
      if (!cdp) return 0;
      await sharedWorkers(contextId).catch(() => undefined);
      let busy = 0;
      const metrics = await answered(cdp.send("Performance.getMetrics").catch(() => null));
      if (metrics === undefined) busy = Infinity;
      const task = metrics?.metrics?.find((one) => one.name === "TaskDuration")?.value;
      const first = main === null;
      if (typeof task === "number") {
        if (!first) busy += Math.max(0, task - main) * 1000;
        main = task;
      }
      for (const worker of workers.values()) {
        if (!worker.started) {
          /* Profiling starts at the first sample: a worker that cannot answer even that is busy. */
          const done = await worker.send("Profiler.enable");
          if (done === undefined) {
            busy = Infinity;
            continue;
          }
          await worker.send("Profiler.setSamplingInterval", { interval: PROFILE_US });
          await worker.send("Profiler.start");
          worker.started = true;
          continue;
        }
        const stopped = await worker.send("Profiler.stop");
        if (stopped === undefined) {
          busy = Infinity;
          continue;
        }
        busy += profiledMs(stopped.result?.profile);
        await worker.send("Profiler.start");
      }
      return first ? null : busy;
    },
  };
}

/**
 * The work allowed per second of watching before the page counts as working: an idle page's own housekeeping (a garbage collection,
 * an animation frame loop with nothing to draw, a timer that changes nothing) stays under it, and a page that computes is far over.
 * It is judged over the last `WORK_WINDOW_MS`, so one stray task is no work and a chunked computation is.
 */
export const WORK_ALLOWANCE_PER_S = 50;
export const WORK_WINDOW_MS = 5_000;

export function stillness(page, { ignoreSockets = null } = {}) {
  let pending = 0;
  let sockets = 0;
  let netAt = Date.now();
  const touch = () => (netAt = Date.now());
  const started = () => {
    pending += 1;
    touch();
  };
  const ended = () => {
    pending = Math.max(0, pending - 1);
    touch();
  };
  page.on("request", started);
  page.on("requestfinished", ended);
  page.on("requestfailed", ended);
  page.on("websocket", (socket) => {
    /* A dev server's own hot-reload socket stays open whatever the page does: it says nothing about the page. */
    if (ignoreSockets?.test(socket.url())) return;
    sockets += 1;
    touch();
    socket.on("framesent", touch);
    socket.on("framereceived", touch);
    socket.on("close", () => {
      sockets = Math.max(0, sockets - 1);
      touch();
    });
  });
  const work = watchWork(page);
  /* The page counts as working until the work is measured: the first sample is only the baseline. */
  let workAt = Date.now();
  let lastSampleAt = null;
  const samples = [];
  return {
    async stillFor(remainingMs) {
      const busy = await work.sample().catch(() => Infinity);
      const now = Date.now();
      if (busy !== null && lastSampleAt !== null) {
        samples.push({ at: now, from: lastSampleAt, busy });
        while (samples.length && samples[0].at < now - WORK_WINDOW_MS) samples.shift();
        const span = (now - Math.min(...samples.map((one) => one.from))) / 1000;
        const total = samples.reduce((sum, one) => sum + one.busy, 0);
        if (total > WORK_ALLOWANCE_PER_S * Math.max(span, 1)) workAt = now;
      } else workAt = now;
      lastSampleAt = now;
      if (pending > 0 || sockets > 0) return 0;
      const inPage = await answered(page.evaluate((left) => window.__canvasStill?.read(left) ?? null, remainingMs).catch(() => null));
      if (!inPage || inPage.dueSoon) return 0;
      return Math.min(now - netAt, inPage.quietMs, now - workAt);
    },
  };
}

/** The longest name a failure line quotes whole; a longer one is cut there and ends in "...". */
const SHOWN_NAME_MOST = 50;
/** A name as a failure line quotes it: on one line, cut at `SHOWN_NAME_MOST` characters. */
export const shownName = (name) => {
  const line = String(name ?? "").replace(/\s+/g, " ").trim();
  const chars = [...line];
  return chars.length > SHOWN_NAME_MOST ? `${chars.slice(0, SHOWN_NAME_MOST).join("").trimEnd()}...` : line;
};

/**
 * One element's accessible name, the name a role lookup compares: read from its accessibility snapshot, else its text. A decorative
 * emoji the app hides from the accessibility tree is not in it, and the live amounts inside a row are.
 */
async function accessibleName(locator) {
  const snapshot = await locator.ariaSnapshot({ timeout: 1000 }).catch(() => "");
  const first = String(snapshot).split("\n")[0] ?? "";
  const quoted = /^\s*-\s*[\w-]+\s+(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/.exec(first);
  if (quoted) {
    const raw = quoted[1] ?? quoted[2] ?? "";
    try {
      return quoted[1] !== undefined ? JSON.parse(`"${raw}"`) : raw.replace(/\\(.)/g, "$1");
    } catch {
      return raw;
    }
  }
  return (await locator.innerText({ timeout: 1000 }).catch(() => "")).trim().replace(/\s+/g, " ");
}

/** The accessible names of what IS showing, the names a step's words are compared with, so a failed step says what it could have meant. */
async function namesShowing(page, roles) {
  const names = new Set();
  for (const role of roles) {
    const all = page.getByRole(role);
    const count = Math.min(await all.count().catch(() => 0), 40);
    for (let at = 0; at < count; at += 1) {
      const one = all.nth(at);
      if (!(await one.isVisible().catch(() => false))) continue;
      const name = shownName(await accessibleName(one));
      if (name) names.add(name);
    }
  }
  return [...names].slice(0, 8);
}

/**
 * The visible matches for a target, waiting up to `ms` for the first one to show. `groups` is a list of lists of locators, tried
 * in order: the first group with anything visible answers. One element can match a role and a label, and counting it twice would
 * call a unique control ambiguous, so what is searched together is only what cannot overlap (the roles), and the looser lookups
 * (label, placeholder) are a later group.
 */
async function visibleMatches(page, groups, ms, giveUp = null) {
  const first = async () => {
    for (const group of groups) {
      const found = await visibleOf(group);
      if (found.length > 0) return group[LEADING] ? Object.assign(found, { leading: true }) : found;
    }
    return [];
  };
  return until(page, first, ms, giveUp);
}

/** What a failure calls the target: `button named "Save"`, or `element matching css=#save`. */
const targetWords = (name, label) => (isCssTarget(name) ? `element matching ${name}` : `${label} named "${name}"`);

/**
 * The note a step leaves when its words met a control only as the start of the control's name (`LEADING`): the full name it acted
 * on, so a press on the wrong control shows in the run's output.
 */
async function leadingNote(target, name, verb) {
  const full = (await accessibleName(target)).replace(/\s+/g, " ").trim();
  return `no control is named exactly "${name}", so it ${verb} the one whose name begins with those words: "${full}"`;
}

/**
 * One control, or an error that says why not: nothing showing, or several without an `nth` to choose. `note(line)` is told when
 * the control answered only by the start of its name (`LEADING`).
 */
async function oneControl(page, step, name, label, lookups, rolesForHelp, appearMs = APPEAR_MS, note = null, verb = "pressed") {
  const found = await visibleMatches(page, lookups(scopeOf(page, step)), appearMs);
  const css = isCssTarget(name);
  if (found.leading && step.nth === undefined && found.length > 1)
    throw new StepError(
      `no ${label} is named exactly "${name}", and ${found.length} visible ${label}s have names that begin with those words: add nth (from 0) or within (a CSS scope) to say which, or name one by its full name`,
      { kind: "ambiguous" },
    );
  if (found.leading && found.length > 0) {
    const at = step.nth === undefined ? 0 : step.nth === -1 ? found.length - 1 : step.nth;
    if (found[at]) note?.(await leadingNote(found[at], name, verb));
  }
  if (found.length === 0) {
    const showing = css ? [] : await namesShowing(page, rolesForHelp);
    throw new StepError(
      `no visible ${targetWords(name, label)}${step.within ? ` inside ${step.within}` : ""}` +
        (showing.length > 0 ? `. What is showing: ${showing.map((one) => `"${one}"`).join(", ")}` : "") +
        `. Matches: ${await matchesNote(page, step, lookups, name)}`,
      { kind: "missing" },
    );
  }
  if (step.nth !== undefined) {
    const at = step.nth === -1 ? found.length - 1 : step.nth;
    if (!found[at])
      throw new StepError(`nth ${step.nth} asked for, and only ${found.length} ${css ? "element(s) matching" : `${label}(s) named`} ${css ? name : `"${name}"`} are showing`, { kind: "missing" });
    return found[at];
  }
  if (found.length > 1)
    throw new StepError(
      `${found.length} visible ${css ? `elements match ${name}` : `${label}s are named "${name}"`}: add nth (from 0) or within (a CSS scope) to say which; nth -1 is the last`,
      { kind: "ambiguous" },
    );
  return found[0];
}

/** The lookups for a control named by its role. `hidden` also finds what the accessibility tree leaves out (the failure note). */
const byRole = (scope, name, roles, hidden = false) => [roles.map((role) => scope.getByRole(role, { name, exact: true, ...(hidden ? { includeHidden: true } : {}) }))];

/**
 * What may stand around a control's words in its name and still leave them its name: spaces, emoji (with their joiners, variation
 * selectors and skin tones), symbols, and the chevrons and bullets a row draws as text. Letters, digits and currency signs never do.
 */
const DECOR = "[\\s\\p{Extended_Pictographic}\\p{Emoji_Modifier}\\p{Regional_Indicator}\\p{So}\\p{Sm}\\p{Sk}\\uFE0E\\uFE0F\\u200D\\u20E3\\u2039\\u203A\\u00AB\\u00BB\\u2022\\u00B7]";
/** A step's words as a pattern, its runs of spaces matching any run. */
const wordsPattern = (name) => String(name).trim().split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
/** A name that is the step's words with emoji, symbols and spaces before or after them: "🛒 Groceries and household" for "Groceries and household". */
export const decoratedName = (name) => new RegExp(`^${DECOR}*${wordsPattern(name)}${DECOR}*$`, "u");
/**
 * A name that begins with the step's words, whole: the steady part of a row's name before its live amounts ("Groceries and household
 * $10 left" for "Groceries and household"), never a longer word ("Incomes" for "Income").
 */
export const leadingName = (name) => new RegExp(`^${DECOR}*${wordsPattern(name)}(?=$|[^\\p{L}\\p{N}\\p{M}_])`, "u");
/** The mark on a lookup group that answers only by the start of a name: its use is noted, and two answers are ambiguous. */
const LEADING = Symbol("leading");

/**
 * The lookups for a control named by its words: its exact name first; then that name with emoji or symbols around it; last, a name
 * that begins with those words, which only answers when nothing nearer does and is noted when it is used.
 */
const byControlName = (scope, name, roles, hidden = false) => {
  const options = (pattern) => ({ name: pattern, ...(hidden ? { includeHidden: true } : {}) });
  return [
    ...byRole(scope, name, roles, hidden),
    roles.map((role) => scope.getByRole(role, options(decoratedName(name)))),
    Object.assign(roles.map((role) => scope.getByRole(role, options(leadingName(name)))), { [LEADING]: true }),
  ];
};
/** The lookups for a field: its role first, then its label, then its placeholder. */
const byField = (scope, name, roles, hidden = false) => [
  ...byRole(scope, name, roles, hidden),
  [scope.getByLabel(name, { exact: true })],
  [scope.getByPlaceholder(name, { exact: true })],
];
/** A `css=` target as a Playwright locator: the one resolver for a selector, used by the steps and by the capture's origins. */
export const cssLocator = (scope, name) => scope.locator(`css=${cssOf(name)}`);
/** The lookup for a target named by a selector: the one thing it can be. */
const bySelector = (scope, name) => [[cssLocator(scope, name)]];

/** The lookups for a control (click, hover, scroll, waitFor): a selector, or the roles it may have. */
const controlLookups = (name, roles) => (scope, hidden) => (isCssTarget(name) ? bySelector(scope, name) : byControlName(scope, name, roles, hidden));
/** The lookups for a field (fill, press.on): a selector, or its role, label or placeholder. */
const fieldLookups = (name, roles) => (scope, hidden) => (isCssTarget(name) ? bySelector(scope, name) : byField(scope, name, roles, hidden));

/**
 * Why each element is not showing, read inside the page: null for one that is. One under aria-hidden names what hides it: the
 * open dialog in front (its label, title or heading, else its first words), or the layer beside it that is not hidden, which is
 * how a dialog library hides the rest of the page.
 */
const HIDDEN_WHY = (els, byName) => {
  const shown = (el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility === "visible" && getComputedStyle(el).display !== "none";
  };
  const words = (text, most = 8) => {
    const all = String(text ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
    return all.length > most ? `${all.slice(0, most).join(" ")}...` : all.join(" ");
  };
  const nameOf = (el) => {
    const labelled = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => id && document.getElementById(id)?.innerText).filter(Boolean).join(" ");
    const heading = el.querySelector("h1,h2,h3,h4,h5,h6,[role=heading]")?.innerText;
    return words(el.getAttribute("aria-label") || labelled || heading || el.innerText);
  };
  const coverOf = (el) => {
    const open = (one) => shown(one) && !one.closest('[aria-hidden="true"]');
    const dialog = [...document.querySelectorAll("[role=dialog],[role=alertdialog],[aria-modal=true],dialog[open]")].filter(open).at(-1);
    if (dialog) return `under the open dialog "${nameOf(dialog)}"`;
    const hidden = el.closest('[aria-hidden="true"]');
    const layer = [...(hidden.parentElement?.children ?? [])].filter((one) => one !== hidden && open(one) && one.innerText.trim()).at(-1);
    return layer ? `under "${nameOf(layer)}"` : null;
  };
  return els.map((el) => {
    for (let at = el; at; at = at.parentElement) if (getComputedStyle(at).display === "none") return "display none";
    if (getComputedStyle(el).visibility !== "visible") return "visibility hidden";
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return `zero size ${Math.round(box.width)}x${Math.round(box.height)}`;
    /* A name lookup reads the accessibility tree, which leaves out anything under aria-hidden. */
    if (byName && el.closest('[aria-hidden="true"]')) {
      const cover = coverOf(el);
      return cover ? `aria-hidden, ${cover}` : "aria-hidden";
    }
    return null;
  });
};

/**
 * What the page had for a target that never showed, as one clause for the failure line: every match in the main frame, hidden or
 * not and why, and the matches inside child frames, which the steps never read. Read once, after the wait is over.
 */
async function matchesNote(page, step, lookups, name) {
  const union = (scope) => lookups(scope, true).flat().reduce((all, one) => all.or(one));
  const main = await union(scopeOf(page, step))
    .evaluateAll(HIDDEN_WHY, !isCssTarget(name))
    .catch(() => []);
  const hidden = main.filter(Boolean);
  let note = `${main.length} in the page${hidden.length > 0 ? `, ${hidden.length} hidden (${[...new Set(hidden)].join(", ")})` : ""}`;
  let inFrames = 0;
  let frames = 0;
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    const count = await union(scopeOf(frame, step)).count().catch(() => 0);
    if (count > 0) {
      inFrames += count;
      frames += 1;
    }
  }
  if (inFrames > 0) note += `, ${inFrames} inside ${frames === 1 ? "an iframe" : `${frames} iframes`}; steps read the main frame only`;
  return note;
}

/**
 * Do the steps, in order, on this page. The caller has validated them (`parseSteps`) and waits for the page to settle
 * again afterwards; this only presses things. Any failure is thrown as a StepError with the step's position and what it was
 * doing, so the capture's failure line reads `home-settings: step 2 (click "Open settings"): no visible button named ...`.
 *
 * `dismissals` is what `loadDismissals` returned, for `closeWelcome: true`.
 */
/**
 * Whether the picture keeps the pointer where the steps left it: only when the last step is a `hover`, which asks for that
 * state. Anything else leaves it on the control it pressed, and a hover state there is not the state the frame names.
 */
export const keepsPointer = (steps) => Boolean(steps?.length && "hover" in steps[steps.length - 1]);

/**
 * The pointer leaves the page: moved outside the viewport, where nothing is under it, so no control keeps a hover state.
 */
export async function pointerAway(page) {
  await page.mouse.move(-1, -1).catch(() => undefined);
}

/** The control a step names, when it names one by its words: what a declared dismissal's button could be. */
const namedTarget = (step) => [step.click, step.fill, step.hover, step.scroll, step.waitFor, step.on, typeof step.closeWelcome === "string" ? step.closeWelcome : null].find((one) => typeof one === "string") ?? null;

/** Where a step's note goes when the caller names no place for it: one line on the error stream, beside the run's other output. */
const defaultNote = (line) => process.stderr.write(`${line}\n`);

/**
 * `onNote(line)` is told, in one line, when a step met its control only by the start of the control's name (the full name it
 * acted on); by default the line goes to the error stream. `giveUp({ step, waitedMs, remainingMs })`, when given, is asked about once a second while a `waitFor` or `waitText` waits: a reason
 * it returns ends that wait early, as a failure of the same kind as running out of time, with the reason in its words. `stepDone(n)`
 * is told each step that got through, as soon as it did.
 */
export async function runSteps(page, steps, { dismissals, giveUp = null, stepDone = null, onNote = defaultNote } = {}) {
  /* The declared overlays are watched for before every press the steps make, one that arrives after load included. */
  await watchDismissals(page, dismissals?.clicks);
  const declared = new Set((dismissals?.clicks ?? []).map((one) => one.click));
  /* How many of the page's own short timers were still to fire when the step before ended (`settleTimers`). */
  let unsettled = 0;
  for (const [at, step] of steps.entries()) {
    /* A step that presses a declared button itself is left to do it. */
    if (declared.has(namedTarget(step))) {
      unsettled = await withDismissalsPaused(page, () => runStep(page, steps, at, { dismissals, giveUp, unsettled, onNote }));
    } else unsettled = await runStep(page, steps, at, { dismissals, giveUp, unsettled, onNote });
    stepDone?.(at + 1);
  }
}

/**
 * The page's short timers: a delay under a second is a change on its way (a screen moving on, a sheet filling). A longer one is the
 * page keeping something up for a person to read (a "Copied" label, a notice that hides after a second and a half), which a frame's
 * next step may press or wait for while it shows, or the page ticking; it is never waited for.
 */
const SHORT_TIMER_MS = 1000;
/** How long a step waits at most for the short timers it started, and the ones they start, to fire. */
export const STEP_SETTLE_MS = 2500;
/**
 * The page's short timers, counted from a step's press on (`mark`), so the next step is pressed only once what the press set going
 * has happened: a code's fourth digit moving its screen on 400 ms later, a sheet filling a moment after it opens. A timer counts
 * when it was set after the press, is shorter than `longMs`, and its code has not already run since the press: one that sets itself
 * again (a clock, a poll) is the page ticking, and is never waited for. `leftFired()` is how many timers set before the press fired
 * after it. Installed again on every press, since a step can load a new document. Self-contained.
 */
export const STEP_TIMERS = (longMs) => {
  if (window.__canvasStepTimers) return;
  const pending = new Map();
  const fired = new Set();
  let leftFired = 0;
  const realSet = window.setTimeout;
  const realClear = window.clearTimeout;
  window.setTimeout = function (handler, ms, ...rest) {
    if (typeof handler !== "function" || !((Number(ms) || 0) < longMs)) return realSet.call(window, handler, ms, ...rest);
    const code = String(handler).slice(0, 400);
    const id = realSet.call(
      window,
      function (...args) {
        if (pending.get(id)?.before && !fired.has(code)) leftFired += 1;
        pending.delete(id);
        fired.add(code);
        return handler.apply(this, args);
      },
      ms,
      ...rest,
    );
    pending.set(id, { code, before: false });
    return id;
  };
  window.clearTimeout = function (id) {
    pending.delete(id);
    return realClear.call(window, id);
  };
  window.__canvasStepTimers = {
    mark: () => {
      fired.clear();
      leftFired = 0;
      for (const one of pending.values()) one.before = true;
    },
    count: () => [...pending.values()].filter((one) => !one.before && !fired.has(one.code)).length,
    countBefore: () => [...pending.values()].filter((one) => one.before && !fired.has(one.code)).length,
    leftFired: () => leftFired,
  };
};
/** Count the page's short timers from now on, the counter installed first when the page has none yet. */
const markTimers = (page) => page.evaluate(`(${STEP_TIMERS.toString()})(${SHORT_TIMER_MS}); window.__canvasStepTimers.mark();`).catch(() => undefined);
/** Wait until no short timer set since the press is left to fire, `STEP_SETTLE_MS` at most; returns how many still are. */
async function settleTimers(page) {
  const until = Date.now() + STEP_SETTLE_MS;
  for (;;) {
    const left = await page.evaluate(() => window.__canvasStepTimers?.count() ?? 0).catch(() => 0);
    if (left === 0 || Date.now() >= until) return left;
    await page.waitForTimeout(25);
  }
}

async function runStep(page, steps, at, { dismissals, giveUp = null, unsettled = 0, onNote = defaultNote }) {
  const step = steps[at];
  const stepGiveUp = giveUp ? (wait) => giveUp({ step: at + 1, ...wait }) : null;
  {
    const label = `step ${at + 1} (${describeStep(step)})`;
    const note = (line) => onNote?.(`${label}: ${line}`);
    /* The first step waits for the page to have arrived too (`FIRST_STEP_MS`). */
    const appear = at === 0 ? FIRST_STEP_MS : APPEAR_MS;
    const textMs = at === 0 ? FIRST_STEP_MS : TEXT_MS;
    /* The control a press acted on, and whether this step pressed at all (`markTimers` just before it). */
    let pressed = null;
    let marked = false;
    const beforePress = async (target = null) => {
      await markTimers(page);
      marked = true;
      /* The element itself, not its locator: a locator would find the same name on the next screen. */
      pressed = target ? await target.elementHandle({ timeout: 1000 }).catch(() => null) : null;
    };
    try {
      if ("click" in step) {
        const roles = step.role ? [step.role] : CLICK_ROLES;
        const target = await oneControl(page, step, step.click, step.role ?? "control", controlLookups(step.click, roles), roles.slice(0, 3), appear, note, "pressed");
        await beforePress(target);
        await target.click({ timeout: 5_000 });
      } else if ("fill" in step) {
        const roles = step.role ? [step.role] : FIELD_ROLES;
        const target = await oneControl(page, step, step.fill, "field", fieldLookups(step.fill, roles), roles, appear);
        await beforePress(target);
        await target.fill(step.with, { timeout: 5_000 });
      } else if ("press" in step) {
        if (step.on) {
          const target = await oneControl(page, {}, step.on, "field", fieldLookups(step.on, FIELD_ROLES), FIELD_ROLES, appear);
          await target.focus({ timeout: 5_000 });
        }
        await beforePress();
        await page.keyboard.press(step.press);
      } else if ("hover" in step) {
        const roles = step.role ? [step.role] : CLICK_ROLES;
        const target = await oneControl(page, step, step.hover, step.role ?? "control", controlLookups(step.hover, roles), roles.slice(0, 3), appear, note, "hovered");
        /* After a press the pointer arrives from outside, as a person's does: one already resting on the control the press hit
           sends no move, and a tooltip that closed on that press opens again only when the pointer comes back. After a hover it
           goes straight on, as along a hover menu, which leaving would close. */
        if (!(at > 0 && "hover" in steps[at - 1])) await pointerAway(page);
        await beforePress(target);
        await target.hover({ timeout: 5_000 });
      } else if ("scroll" in step) {
        const roles = step.role ? [step.role] : CLICK_ROLES;
        const target = await oneControl(page, step, step.scroll, step.role ?? "control", controlLookups(step.scroll, roles), roles.slice(0, 3), appear, note, "scrolled to");
        /* Where the page and every scroller around the target stand, before and after: a scroll that moved none of them leaves the
           frame a copy of the page as it opens. */
        const moved = await target.evaluate(
          (el, top) => {
            /* Already in full view, inside the window and inside every scroller around it: nothing to scroll to. */
            if (top === null) {
              const box = el.getBoundingClientRect();
              let inView = box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth;
              for (let at = el.parentElement; inView && at; at = at.parentElement) {
                const style = getComputedStyle(at);
                if (!/(auto|scroll)/.test(`${style.overflowY}${style.overflowX}`)) continue;
                const frame = at.getBoundingClientRect();
                inView = box.top >= frame.top && box.bottom <= frame.bottom && box.left >= frame.left && box.right <= frame.right;
              }
              if (inView) return false;
            }
            const where = () => {
              const all = [window.scrollX, window.scrollY, el.scrollTop, el.scrollLeft];
              for (let at = el.parentElement; at; at = at.parentElement) all.push(at.scrollTop, at.scrollLeft);
              return all.join(",");
            };
            const before = where();
            if (top !== null) el.scrollTo({ top, behavior: "instant" });
            else el.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
            return where() !== before;
          },
          step.to !== undefined ? step.to : null,
        );
        if (!moved)
          throw new StepError(
            `the scroll moved nothing: "${step.scroll}" was already on the screen, or nothing around it scrolls, so the picture would show the page as it opens. Point the scroll at something below the first screen`,
            { kind: "scroll-no-move" },
          );
      } else if ("waitFor" in step) {
        const roles = step.role ? [step.role] : CLICK_ROLES;
        const seconds = step.seconds ?? WAIT_FOR_SECONDS;
        const lookups = controlLookups(step.waitFor, roles);
        const found = await visibleMatches(page, lookups(scopeOf(page, step)), seconds * 1000, stepGiveUp);
        if (found.length === 0)
          throw new StepError(
            `no visible ${targetWords(step.waitFor, step.role ?? "control")}${step.within ? ` inside ${step.within}` : ""} ` +
              (found.gaveUp ? `after ${Math.round(found.gaveUp.afterMs / 1000)}s of its ${seconds}s: ${found.gaveUp.reason}. ` : `within ${seconds}s. `) +
              `Matches: ${await matchesNote(page, step, lookups, step.waitFor)}`,
            { kind: "missing" },
          );
        if (found.leading) note(await leadingNote(found[0], step.waitFor, "waited for"));
      } else if ("waitText" in step) {
        const waitMs = step.seconds !== undefined ? step.seconds * 1000 : textMs;
        const shown = await until(page, async () => ((await readSurfaceText(page)).includes(step.waitText) ? [true] : []), waitMs, stepGiveUp);
        if (shown.length === 0)
          throw new StepError(
            `"${step.waitText}" never appeared on the open surface ` + (shown.gaveUp ? `after ${Math.round(shown.gaveUp.afterMs / 1000)}s of its ${waitMs / 1000}s: ${shown.gaveUp.reason}` : `within ${waitMs / 1000}s`),
            { kind: "text" },
          );
      } else if ("closeWelcome" in step) {
        if (step.closeWelcome === true) {
          if (!dismissals?.clicks?.length)
            throw new StepError(`closeWelcome: true performs the click steps of design-canvas/dismiss.json and this project has none: name the button instead, closeWelcome: "Got it"`, { kind: "failed" });
          const limit = Date.now() + WELCOME_MS;
          while ((await clickDismissals(page, dismissals.clicks)).length === 0 && Date.now() < limit) await page.waitForTimeout(250);
        } else {
          const limit = Date.now() + WELCOME_MS;
          for (;;) {
            const showing = await visibleOf(["button", "link"].map((role) => page.getByRole(role, { name: step.closeWelcome, exact: true })));
            if (showing.length > 0) {
              await showing[0].click({ timeout: 5_000 });
              break;
            }
            if (Date.now() >= limit) break;
            await page.waitForTimeout(250);
          }
        }
      }
    } catch (error) {
      const first = String(error?.message ?? error).split("\n")[0];
      throw new StepError(`${label}: ${first}`, { kind: error instanceof StepError ? error.kind : "failed", step: at + 1 });
    }
    /* A beat for the page to react before the next press: a dialog mounting, a field enabling. */
    await page.waitForTimeout(200);
    if (!marked) return 0;
    if (unsettled === 0) await pressed?.dispose().catch(() => undefined);
    /* Then what the press set going, on the page's own short timers: the next step is pressed on the screen this one leads to, never
       on one about to change (a code's screen moving on a moment after its last digit). */
    const left = await settleTimers(page);
    /* The page was still changing when this step pressed (the step before outlasted its wait), and a timer set before this press then
       replaced the very control it pressed: the press went to a screen that was leaving, so what follows is not the frame's screen. */
    if (unsettled > 0) {
      /* What was still on its way when this step pressed is let happen first, with the same patience. */
      for (const until = Date.now() + STEP_SETTLE_MS; Date.now() < until; ) {
        if (((await page.evaluate(() => window.__canvasStepTimers?.countBefore() ?? 0).catch(() => 0)) ?? 0) === 0) break;
        await page.waitForTimeout(25);
      }
      const leftFired = await page.evaluate(() => window.__canvasStepTimers?.leftFired() ?? 0).catch(() => 0);
      const gone = pressed ? !(await pressed.evaluate((el) => el.isConnected).catch(() => false)) : false;
      await pressed?.dispose().catch(() => undefined);
      if (leftFired > 0 && gone)
        throw new StepError(
          `${label}: pressed while the page was still changing on its own after the step before (its timers ran past ${STEP_SETTLE_MS / 1000}s), and that change then replaced what this step pressed, so the press went to a screen that was leaving and the frame would show another screen. Add a waitText or waitFor step for what the next screen shows before this step`,
          { kind: "failed", step: at + 1 },
        );
    }
    return left;
  }
}

