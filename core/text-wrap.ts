"use client";

/**
 * design-canvas core: no word alone on the last line of any text the canvas wraps. Every line of words on the page the canvas
 * draws (its tooltips and boxes too, which are drawn on the page's body) breaks the way `text-wrap-style: pretty` does, and centered
 * text (an empty tab's card, a hint) is balanced; text that never wraps (`white-space: nowrap`) is untouched, since the style only
 * picks where a wrapping line breaks. A browser without the style (Safari before 26) gets the same promise another way
 * (`useLastWordsKept`): the last two words of every text are joined by a no-break space, so they always wrap together.
 */
import { useEffect } from "react";

/** The page that holds a canvas: everything on it, the canvas root and what is drawn beside it on the body. */
const PAGE = "body:has([data-canvas-theme])";
export const TEXT_WRAP_CSS = `${PAGE}{text-wrap-style:pretty}${PAGE} .text-center{text-wrap-style:balance}`;

const NBSP = "\u00a0";
/** The last gap between two words, when it is a plain space and not already a no-break one. */
const LAST_GAP = /[ \t\r\n]+(?=[^ \t\r\n\u00a0]+[ \t\r\n]*$)/;
const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT", "CODE", "PRE"]);

/** The text with its last two words joined, or the text itself when there is nothing to join. */
export function joinLastWords(text: string): string {
  const words = text.trim().split(/[ \t\r\n\u00a0]+/);
  if (words.length < 2 || text.trimEnd().slice(0, -words[words.length - 1].length).endsWith(NBSP)) return text;
  return text.replace(LAST_GAP, NBSP);
}

function keepIn(node: Node) {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  for (let text = node.nodeType === Node.TEXT_NODE ? (node as Text) : (walker.nextNode() as Text | null); text; text = walker.nextNode() as Text | null) {
    const parent = text.parentElement;
    if (!parent || SKIP.has(parent.tagName) || parent.isContentEditable) continue;
    const joined = joinLastWords(text.data);
    if (joined !== text.data) text.data = joined;
    if (node.nodeType === Node.TEXT_NODE) break;
  }
}

/** Where the browser cannot break lines prettily, joins the last two words of every text on the page as it is drawn. */
export function useLastWordsKept() {
  useEffect(() => {
    if (typeof CSS === "undefined" || CSS.supports("text-wrap-style", "pretty")) return;
    keepIn(document.body);
    const watch = new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === "characterData") keepIn(change.target);
        else change.addedNodes.forEach(keepIn);
      }
    });
    watch.observe(document.body, { subtree: true, childList: true, characterData: true });
    return () => watch.disconnect();
  }, []);
}
