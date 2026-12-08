/**
 * design-canvas — steps on a phone or tablet app: the same eight step types as the web (`steps.mjs`), done through an app driver
 * (`tool/drivers/`) over the tree it reads, so "the control named Pay" means one thing on every platform and on the web.
 *
 *   { click: "Pay" }                    the one showing control with that exact name (`role`, `within`, `nth` as on the web), tapped
 *   { fill: "Email", with: "a@b.c" }    a field by its label, then its placeholder, then the nameless field its words are
 *                                       drawn on or beside (a placeholder the app draws as a text of its own); its text replaced
 *   { press: "Enter", on: "Email" }     a key; `on` focuses the field first
 *   { waitText: "Saved" }               until the words are on the open surface (the open stack, else the screen), a label's line
 *                                       breaks read as spaces; `seconds`
 *                                       lengthens the wait, as on waitFor
 *   { closeWelcome: "Got it" }          tapped when it shows, skipped without a word when not; `true` does dismiss.json's clicks
 *   { scroll: "Order 1040" }            the control brought into view; below the fold, the list around it is swiped until it shows
 *   { waitFor: "tag=list" }             until a control or a test id shows (30 seconds unless `seconds` says); with no `role`, a
 *                                       plain name is met by words showing as that one line too (a headline), line breaks as spaces
 *   { hover: ... }                      refused: a phone or tablet has no pointer to rest
 *
 * A target is a control's exact accessible name or `tag=<id>`, the platform's test id; `css=` is refused, and so is `scroll`'s
 * `to`, since an app on a device has neither CSS nor a pixel offset to set. `parseSteps(steps, { backend: "device" })` refuses
 * all of these before anything runs; the run refuses them again for a list that was not parsed for a device.
 *
 * The waits are the web's: the first step waits 25 seconds for its control or its words, later steps 10 for a control and 15 for
 * words, a disabled control 5 more before the press fails. Every failure is a `StepError` with the step's position and what it
 * was doing, in the web's words (`step 2 (click "Edit"): 2 visible controls are named "Edit": add nth ...`), and it is final.
 *
 * A `scroll` step that moves nothing (its target already on the screen, or in a bar that never scrolls) fails with the kind
 * `scroll-no-move`: the frame would be a copy of the page as it opens.
 *
 * `requireChange` (the capture sets it for a frame with steps and no claim) holds the steps to what they are for: the screen right
 * before the first press and after the last step must differ, or the run fails with the kind `steps-no-change`, since such a
 * picture shows the screen the frame started on. Steps that only wait or scroll press nothing and are never held to it.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { describeNode, findTarget, isNearTarget, isShowing, isTextTarget, matchesNote, oneLine, showingMatches, showsLine, stateSignature, surfaceText, surfaceWords, targetWords } from "./drivers/tree.mjs";
import { CLICK_ROLES, FIELD_ROLES, FIRST_STEP_MS, StepError, WAIT_FOR_SECONDS, describeStep, isTagTarget, parseSteps } from "./steps.mjs";

/** The beat after each step, for the app to react before the next press (the web waits the same 200 ms). */
export const STEP_BEAT_MS = 200;
/** How long a later step's control may take to appear, and its words (the web's `APPEAR_MS` and `TEXT_MS`). */
const APPEAR_MS = 10_000;
const TEXT_MS = 15_000;
/** How long a `closeWelcome` looks for something to close (the web's `WELCOME_MS`). */
const WELCOME_MS = 2_000;
/** How long a disabled control may take to become pressable, as a browser's press waits for an enabled button. */
const ENABLE_MS = 5_000;
/** How often the tree is read again while waiting. */
const POLL_MS = 250;
/** How long a screen that has not changed after the last step is given to change (a page that arrives after a request). */
export const CHANGE_MS = 5_000;
/** The most swipes a `scroll` makes looking for a control below the fold. */
const MAX_SWIPES = 10;

const realClock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };

/**
 * What a person sees of a tree, for telling whether steps changed the screen: its route, its open surfaces, and each showing
 * node's role, test id, words, value, state and place. Finer than `stateSignature`, so a typed field, a toggled switch or a moved
 * list counts as a change.
 */
export function screenLook(tree) {
  const at = (box) => (box ? ["x", "y", "w", "h"].map((key) => Math.round(Number(box[key]) || 0)).join(",") : "");
  const nodes = (tree?.nodes ?? [])
    .filter((node) => isShowing(tree, node))
    .map((node) => [node.role ?? "", node.tag ?? "", node.label ?? "", node.value ?? "", node.selected === true, node.enabled !== false, at(node.box)].join("|"))
    .sort();
  return JSON.stringify([tree?.route ?? null, (tree?.surfaces ?? []).map((one) => `${one?.role ?? ""}:${one?.title ?? ""}`), nodes]);
}

/** Whether the open surface holds these words: as written, or within one label once its line breaks and spaces are one space. */
export const holdsText = (tree, words) => surfaceText(tree).includes(words) || surfaceWords(tree).some((one) => oneLine(one).includes(oneLine(words)));

/** "one of 2 controls named "Edit" (nth 0)": a step's choice among same-named controls, for the no-change line. */
const nthWords = (count, spec, nth) => `one of ${count} ${spec.label ?? "control"}s ${isTagTarget(spec.name) ? `matching ${spec.name}` : `named "${spec.name}"`} (nth ${nth})`;

/**
 * Whether a target shows whole: inside the screen and inside the visible area of the smallest scroller around it (a list that
 * ends above a fixed footer band hides what lies behind that band, though it is on the screen).
 */
export function inFullView(tree, target, screen) {
  const box = target.box;
  const x = box.x + box.w / 2;
  const y = box.y + box.h / 2;
  const area = (one) => one.box.w * one.box.h;
  const scroller = (tree?.nodes ?? [])
    .filter((one) => one !== target && one.id !== target.id && (one.actions ?? []).includes("scroll") && one.box && area(one) > area(target) * 1.5)
    .filter((one) => x >= one.box.x && x <= one.box.x + one.box.w && y >= one.box.y && y <= one.box.y + one.box.h)
    .sort((a, b) => area(a) - area(b))[0];
  /* A target that scrolls with a list no list's visible area holds lies outside it, behind whatever is fixed over that part. */
  const lists = (tree?.nodes ?? []).filter((one) => one !== target && one.id !== target.id && (one.actions ?? []).includes("scroll") && one.box && area(one) > area(target) * 1.5);
  if (!scroller && (target.actions ?? []).includes("scroll") && lists.length > 0) return false;
  const top = Math.max(-1, scroller ? scroller.box.y - 1 : -1);
  const bottom = Math.min(screen.h + 1, scroller ? scroller.box.y + scroller.box.h + 1 : screen.h + 1);
  return box.y >= top && box.y + box.h <= bottom;
}

/**
 * The nameless field a name's words are drawn on or beside, or null: a field whose placeholder the app draws as a text of its own
 * (a ZStack of a Text and an empty TextField) has neither name nor placeholder in the tree, and the words a person reads on it are
 * that text's. The words must show as one node's whole label; the field is the showing nameless field of `roles` on the same
 * surface whose box holds the words' middle, else the nearest one on the same row. Two words nodes, or two fields equally near,
 * answer null, so a step never types into a guess.
 */
export function fieldUnderWords(tree, name, roles = FIELD_ROLES) {
  if (typeof name !== "string" || !name.trim() || isTagTarget(name) || isNearTarget(name) || isTextTarget(name)) return null;
  const want = oneLine(name);
  const nodes = (tree?.nodes ?? []).filter((node) => isShowing(tree, node) && node.box);
  const words = nodes.filter((node) => oneLine(node.label) === want && !roles.includes(node.role));
  if (words.length !== 1) return null;
  const text = words[0];
  const fields = nodes.filter((node) => roles.includes(node.role) && !oneLine(node.label) && node.surface === text.surface && (node.actions ?? []).includes("setText"));
  const mid = { x: text.box.x + text.box.w / 2, y: text.box.y + text.box.h / 2 };
  const holds = fields.filter((node) => mid.x >= node.box.x && mid.x <= node.box.x + node.box.w && mid.y >= node.box.y && mid.y <= node.box.y + node.box.h);
  if (holds.length === 1) return holds[0];
  if (holds.length > 1) return null;
  const row = fields.filter((node) => node.box.y < text.box.y + text.box.h && node.box.y + node.box.h > text.box.y);
  if (row.length === 0) return null;
  const far = (node) => Math.abs(node.box.x + node.box.w / 2 - mid.x);
  const sorted = row.sort((a, b) => far(a) - far(b));
  return sorted.length > 1 && far(sorted[0]) === far(sorted[1]) ? null : sorted[0];
}

/** The line a scroll step that moved nothing fails with, on a device and in a browser. */
export const scrollMovedNothing = (target) =>
  `the scroll moved nothing: "${target}" was already on the screen, or nothing around it scrolls, so the picture would show the page as it opens. Point the scroll at something below the first screen`;

/** A step a device cannot do, refused in `parseSteps`'s own words (`css=`, `hover`, `scroll.to`), as a StepError. */
function refuseOffDevice(step) {
  try {
    parseSteps([step], { backend: "device", where: "step" });
  } catch (error) {
    throw new StepError(String(error.message).replace(/^step: steps\[0\] /, ""), { kind: "failed" });
  }
}

/**
 * Do the steps, in order, on the app the driver has open. The caller opened the frame's address and validated the steps
 * (`parseSteps(steps, { backend: "device" })`) and waits for the app to settle afterwards; this only presses things.
 * `dismissals` is what `loadDismissals` returned, for `closeWelcome: true`; `clock` is `{ now, sleep }` (the real one by default).
 */
export async function runDeviceSteps(driver, steps, { dismissals, clock = realClock, requireChange = false } = {}) {
  /* The last tree read, and the screen as it was right before the first press (null until something is pressed). */
  let lastTree = null;
  let before = null;
  /* The steps that picked one of several same-named controls by `nth`: the usual cause of a press that changed nothing. */
  const assumed = [];
  /* The tree now, or a final error: a driver that reads none (deep links only) can open and photograph, never press. An app
     showing its framework's error screen (a page that crashed) fails here, by the error's first line. */
  const read = async () => {
    const tree = await driver.tree();
    if (!tree)
      throw new StepError(`the ${driver.name ?? "app"} driver reads no tree from the app, so it cannot press, type or wait for words: reach this state by its address or a pinned state`, { kind: "failed" });
    if (typeof tree.appError === "string" && tree.appError) throw new StepError(tree.appError, { kind: "app-error" });
    lastTree = tree;
    return tree;
  };
  /* Act, or fail the step with the app's reason. A press, a typed text or a key is the steps changing the screen. */
  const act = async (request) => {
    if (before === null && request.action !== "scroll") before = screenLook(lastTree ?? (await read()));
    const result = await driver.act(request);
    if (!result?.ok) throw new StepError(result?.why ?? `the app did not ${request.action} ${describeNode(request.node)}`, { kind: "failed" });
  };
  /*
   * One target, waiting up to `ms` for anything to show, then the web's verdict: the node, or missing, or ambiguous. `onMiss` runs
   * instead of the pause while nothing shows (a `scroll` swipes there) and says whether it moved the app.
   */
  const one = async (spec, ms, onMiss = null) => {
    const limit = clock.now() + ms;
    for (;;) {
      const tree = await read();
      if (showingMatches(tree, spec).length > 0 || clock.now() >= limit) {
        const found = findTarget(tree, spec);
        if (found.error) throw new StepError(found.error.message, { kind: found.error.kind });
        return found.node;
      }
      if (!(onMiss && (await onMiss(tree)))) await clock.sleep(POLL_MS);
    }
  };
  /* A control that shows but is disabled is waited on, as a browser's press waits for it, then the step fails. */
  const enabled = async (spec, node, what) => {
    const limit = clock.now() + ENABLE_MS;
    let now = node;
    while (now.enabled === false) {
      if (clock.now() >= limit) throw new StepError(`${what} stayed disabled for ${ENABLE_MS / 1000}s`, { kind: "failed" });
      await clock.sleep(POLL_MS);
      const found = findTarget(await read(), spec);
      if (found.error) throw new StepError(found.error.message, { kind: found.error.kind });
      now = found.node;
    }
    return now;
  };
  /* The dismiss.json clicks that show, tapped; how many fired. */
  const dismissNow = async (clicks) => {
    let fired = 0;
    for (const click of clicks) {
      const found = showingMatches(await read(), { name: click.click, roles: ["button", "link"], within: click.within ?? undefined });
      if (found.length === 0) continue;
      await act({ node: found[0], action: "tap" });
      fired += 1;
      await driver.idle({ ms: POLL_MS });
    }
    return fired;
  };

  for (const [at, step] of steps.entries()) {
    const label = `step ${at + 1} (${describeStep(step)})`;
    /* The first step waits for the app to have arrived too (`FIRST_STEP_MS`). */
    const appear = at === 0 ? FIRST_STEP_MS : APPEAR_MS;
    const textMs = at === 0 ? FIRST_STEP_MS : TEXT_MS;
    try {
      refuseOffDevice(step);
      if ("click" in step) {
        const spec = { name: step.click, kind: "control", roles: step.role ? [step.role] : CLICK_ROLES, within: step.within, nth: step.nth, label: step.role ?? "control" };
        const target = await enabled(spec, await one(spec, appear), targetWords(step.click, spec.label));
        if (step.nth !== undefined && step.nth !== null) {
          const count = showingMatches(lastTree, spec).length;
          if (count > 1) assumed.push(`Step ${at + 1} pressed ${nthWords(count, spec, step.nth)}`);
        }
        await act({ node: target, action: "tap" });
      } else if ("fill" in step) {
        const spec = { name: step.fill, kind: "field", roles: step.role ? [step.role] : FIELD_ROLES, within: step.within, label: "field" };
        /* A field by its name or placeholder first; one whose words are drawn as a text of their own on it is met too, the wait
           ending as soon as either shows. */
        const drawnOn = (tree) => (step.within ? null : fieldUnderWords(tree, step.fill, spec.roles));
        let target = null;
        for (const limit = clock.now() + appear; ; ) {
          const tree = await read();
          if (showingMatches(tree, spec).length > 0) {
            target = await one(spec, 0);
            break;
          }
          target = drawnOn(tree);
          if (target || clock.now() >= limit) break;
          await clock.sleep(POLL_MS);
        }
        target ??= await one(spec, 0);
        if (!(target.actions ?? []).includes("setText")) throw new StepError(`${describeNode(target)} takes no typed text`, { kind: "failed" });
        await act({ node: target, action: "setText", text: step.with });
      } else if ("press" in step) {
        let target = null;
        if (step.on) {
          target = await one({ name: step.on, kind: "field", roles: FIELD_ROLES, label: "field" }, appear);
          await act({ node: target, action: (target.actions ?? []).includes("focus") ? "focus" : "tap" });
        }
        await act({ node: target, action: "key", text: step.press });
      } else if ("waitText" in step) {
        const waitMs = step.seconds !== undefined ? step.seconds * 1000 : textMs;
        const limit = clock.now() + waitMs;
        let tree = await read();
        while (!holdsText(tree, step.waitText) && clock.now() < limit) {
          await clock.sleep(POLL_MS);
          tree = await read();
        }
        if (!holdsText(tree, step.waitText)) throw new StepError(`"${step.waitText}" never appeared on the open surface within ${waitMs / 1000}s`, { kind: "text" });
      } else if ("closeWelcome" in step) {
        const limit = clock.now() + WELCOME_MS;
        if (step.closeWelcome === true) {
          if (!dismissals?.clicks?.length)
            throw new StepError(`closeWelcome: true performs the click steps of design-canvas/dismiss.json and this project has none: name the button instead, closeWelcome: "Got it"`, { kind: "failed" });
          while ((await dismissNow(dismissals.clicks)) === 0 && clock.now() < limit) await clock.sleep(POLL_MS);
        } else {
          for (;;) {
            const showing = showingMatches(await read(), { name: step.closeWelcome, roles: ["button", "link"] });
            if (showing.length > 0) {
              await act({ node: showing[0], action: "tap" });
              break;
            }
            if (clock.now() >= limit) break;
            await clock.sleep(POLL_MS);
          }
        }
      } else if ("scroll" in step) {
        const spec = { name: step.scroll, kind: "control", roles: step.role ? [step.role] : CLICK_ROLES, within: step.within, nth: step.nth, label: step.role ?? "control" };
        /* Below the fold a control is often not in the tree at all: the list holding it is swiped a page at a time, until it shows
           or the list stops moving. */
        let swipes = 0;
        let stuck = false;
        const swipe = async (tree) => {
          if (stuck || swipes >= MAX_SWIPES) return false;
          const scroller = (tree.nodes ?? []).find((node) => (node.actions ?? []).includes("scroll") && isShowing(tree, node));
          if (!scroller) return false;
          const before = stateSignature(tree);
          swipes += 1;
          await act({ node: scroller, action: "scroll", text: "down" });
          await driver.idle({ ms: STEP_BEAT_MS });
          if (stateSignature(await read()) === before) stuck = true;
          return true;
        };
        const target = await one(spec, appear, swipe);
        /* A target already in full view (inside the screen, when the driver can say how big it is) is nothing to scroll to. */
        const screen = swipes === 0 && typeof driver.screen === "function" ? await driver.screen().catch(() => null) : null;
        if (screen && target.box && inFullView(lastTree, target, screen)) throw new StepError(scrollMovedNothing(step.scroll), { kind: "scroll-no-move" });
        const still = swipes === 0 ? screenLook(lastTree) : null;
        await act({ node: target, action: "scroll" });
        /* A scroll that moved nothing (its target already on the screen, or in a bar that never scrolls) leaves the frame a copy of
           the page as it opens, which a "scrolled" frame is not. */
        if (still !== null) {
          await driver.idle({ ms: STEP_BEAT_MS });
          if (screenLook(await read()) === still) throw new StepError(scrollMovedNothing(step.scroll), { kind: "scroll-no-move" });
        }
      } else if ("waitFor" in step) {
        const seconds = step.seconds ?? WAIT_FOR_SECONDS;
        const spec = { name: step.waitFor, kind: "control", roles: step.role ? [step.role] : CLICK_ROLES, within: step.within };
        /* With no role asked, a plain name is also met by words that show as that one line (a headline, a title), compared the way
           the tree reports them: a line break or a run of spaces in a label is one space. */
        const plain = !step.role && !isTagTarget(step.waitFor) && !isTextTarget(step.waitFor) && !isNearTarget(step.waitFor);
        const met = (tree) => showingMatches(tree, spec).length > 0 || (plain && showsLine(tree, step.waitFor, step.within));
        const limit = clock.now() + seconds * 1000;
        let tree = await read();
        while (!met(tree) && clock.now() < limit) {
          await clock.sleep(POLL_MS);
          tree = await read();
        }
        if (!met(tree))
          throw new StepError(
            `no visible ${targetWords(step.waitFor, step.role ?? "control")}${step.within ? ` inside ${step.within}` : ""} within ${seconds}s. Matches: ${matchesNote(tree, spec)}`,
            { kind: "missing" },
          );
      }
    } catch (error) {
      const first = String(error?.message ?? error).split("\n")[0];
      throw new StepError(`${label}: ${first}`, { kind: error instanceof StepError ? error.kind : "failed", step: at + 1 });
    }
    /* A beat for the app to react before the next press: a sheet sliding in, a field enabling. */
    await driver.idle({ ms: STEP_BEAT_MS });
  }

  /* Nothing pressed (only waits and scrolls), or nothing asked: done. Else the screen must have changed, given a moment. */
  if (!requireChange || before === null) return;
  const limit = clock.now() + CHANGE_MS;
  while (screenLook(await read()) === before) {
    if (clock.now() >= limit) {
      const lead = "the screen did not change after its steps, so the frame would show the screen it started on: check the step targets";
      throw new StepError(
        assumed.length > 0
          ? `${lead}. ${assumed.join(". ")}, and a target that matches two controls is the usual cause`
          : `${lead} (each must be the control that leads to this state), or add expect with words this state shows`,
        { kind: "steps-no-change" },
      );
    }
    await driver.idle({ ms: POLL_MS });
    await clock.sleep(POLL_MS);
  }
}
