/**
 * design-canvas — how the explorers (explore.mjs on the web, explore-device.mjs on a device) tell one list's doors from different
 * doors that share a name.
 *
 * Rows of one list open the same surface with other data (Edit on order 1040, then on order 1041): the second is the same state and
 * is not kept again. Two controls that only share a name (an Edit in each of two sections) open different surfaces, and each is a
 * door of its own. A surface's own title tells them apart when it has one; when it has none, what the press opened says it: the
 * lines the new state shows that the state before it did not, with their numbers taken out, so a count or an id is data while a
 * different sheet is a different door.
 *
 * DELETE WITH: the design-canvas/ folder.
 */

/** A line with its numbers taken out: a different count or id is the same copy. */
const unnumbered = (line) => String(line ?? "").replace(/\d+([.,:]\d+)*/g, "#");

/**
 * What a press opened, for telling doors apart: the lines `after` shows that `before` did not, numbers out, sorted, one per line.
 * `before` and `after` are sets (or lists) of the lines each state shows. Empty when the press added no line.
 */
export function whatOpened(before, after) {
  const had = new Set([...(before ?? [])].map(unnumbered));
  return [...new Set([...(after ?? [])].map(unnumbered).filter((line) => !had.has(line)))].sort().join("\n");
}
