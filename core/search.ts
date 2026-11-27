/**
 * design-canvas core: find on the canvas, the way a browser finds on a page.
 *
 * A match is a run of text the canvas draws on the tab in view: a section heading, a frame's title, a file badge, a label on
 * an arrow, an explanation panel; never the text inside a picture or on a control. `findInText` is the matching, pure and
 * tested without a browser; each of those texts is drawn through `Findable` (canvas-search.tsx), which marks its matches.
 */

/** Lower case, accents folded, so "cafe" finds "Café". */
export const fold = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Where the query appears in a text, as [start, end) offsets into the text: case and accents ignored, a run of white space
 * matching any run of white space. Matches do not overlap. An empty query finds nothing.
 */
export function findInText(text: string, query: string): Array<[number, number]> {
  const wanted = fold(query).replace(/\s+/g, " ").trim();
  if (!wanted) return [];
  let folded = "";
  const from: number[] = [];
  for (let at = 0; at < text.length; at += 1) {
    const one = /\s/.test(text[at]) ? " " : fold(text[at]);
    if (one === " " && folded.endsWith(" ")) continue;
    for (let unit = 0; unit < one.length; unit += 1) from.push(at);
    folded += one;
  }
  const found: Array<[number, number]> = [];
  for (let at = folded.indexOf(wanted); at !== -1; at = folded.indexOf(wanted, at + wanted.length))
    /* The end is where the next letter starts, so a mark that folds to nothing stays with its letter. */
    found.push([from[at], from[at + wanted.length] ?? text.length]);
  return found;
}
