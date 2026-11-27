/**
 * Waiting for an exploration option to be drawn into a plain app's real screen before its frame is judged (capture.mjs).
 *
 * The page's own text arrives before the canvas runtime fills the option's mark, so on a cold page (the first frame of a run)
 * a check made at "loaded" can find the mark still empty. `waitForOptionMark` waits for the mark; `checkWhenDrawn` runs the
 * check, and runs it once more after a short wait when the only finding is that nothing was drawn.
 */

/** The option check's line for an option the runtime put nothing for (`checkOptionFrame` in platforms/web-plain.mjs). */
export const OPTION_NOT_PLACED = /the canvas runtime put nothing where the map's "at" points/;
/** How long a frame whose option came out empty waits before its one more check. */
export const OPTION_RETRY_MS = 1_500;
/** How long the check waits for the option's mark to be drawn. */
export const OPTION_MARK_MS = 8_000;

/**
 * Waits until the option's own mark (`expectSelector`, `[data-explore-state="<option>:<state>"]:not(:empty)`) is on the page, for
 * at most `timeout`. True when it is; false when the frame names no mark or it never came (the check then says so).
 */
export async function waitForOptionMark(page, screen, timeout = OPTION_MARK_MS) {
  const selector = screen?.expectSelector;
  if (!selector || !/data-explore-state/.test(selector)) return false;
  return page.waitForSelector(selector, { state: "attached", timeout }).then(
    () => true,
    () => false,
  );
}

/**
 * The option check once the option is drawn: `check()` returns the problems. A result whose only kind is "nothing was drawn" is
 * checked once more after `retryMs` and a second wait for the mark. Returns the last problems.
 */
export async function checkWhenDrawn(page, screen, check, { retryMs = OPTION_RETRY_MS, timeout = OPTION_MARK_MS } = {}) {
  await waitForOptionMark(page, screen, timeout);
  let refused = await check();
  if (refused.some((line) => OPTION_NOT_PLACED.test(line))) {
    await page.waitForTimeout(retryMs);
    await waitForOptionMark(page, screen, timeout);
    refused = await check();
  }
  return refused;
}
