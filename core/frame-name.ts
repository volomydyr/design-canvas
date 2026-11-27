/**
 * A frame's name as the reviewer and the agent read it, where one device tab holds more than one kind of that device.
 *
 * A phone tab can hold a regular phone's frames and a foldable's two folds. Each declaration words its own labels, so the
 * device lands anywhere in them ("iPhone 17" first, "unfolded" in the middle, ", folded" last). On such a tab the canvas builds
 * every frame's name itself as "<device or variant>: <screen>", from what the frame declares: its `device` and `fold`, and the
 * names the canvas declares for that device (`devices.<device>.name`, the regular device, and `.foldable`, the foldable's,
 * to which the fold is added: "Duo Folded"). Without them the canvas's own words stand in ("Phone", "Phone Folded").
 *
 * Device words a label already holds are taken out, so nothing is said twice: the declared names wherever they open or close the
 * label, and the canvas's own words ("Phone", "Folded") only where they are set off as a device (after a comma or dash, before a
 * colon, in parentheses), so a screen truly called "Folded Laundry" keeps its name. A screen's own words, its states among them,
 * stay as declared. A tab with one kind of device keeps today's names, and an exploration's frames keep the names their
 * question map gave them.
 *
 * Every place a frame's name is shown or sent builds it here: the caption under the frame (and so find), the comment's stored
 * label, the hand-off prompt, drain's lines, the team page and review-comments.mjs.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { DEFAULT_DEVICE, DEVICE_NAME, type CanvasDeclaration, type CanvasDevice, type CanvasScreen } from "./types";

type Fold = CanvasScreen["fold"];
const FOLD_WORD = { folded: "Folded", unfolded: "Unfolded" } as const;

/** The name of one kind of a device: its declared name, or the foldable's with its fold, else the canvas's own words. */
export function variantName(declaration: Pick<CanvasDeclaration, "devices">, device: CanvasDevice, fold: Fold): string {
  const entry = declaration.devices?.[device];
  const own = DEVICE_NAME[device] ?? "Phone";
  if (!fold) return entry?.name?.trim() || own;
  return `${entry?.foldable?.trim() || own} ${FOLD_WORD[fold]}`;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SET_OFF = "[,:;\\-–—]";

/** A label without the words that say this frame's device: `strong` wherever they open or close it, `weak` only where set off. */
function withoutDevice(label: string, strong: string[], weak: string[]): string {
  let text = ` ${label} `;
  const words = [...strong.map((one) => ({ one, strong: true })), ...weak.map((one) => ({ one, strong: false }))]
    .filter(({ one }) => one.trim())
    .sort((a, b) => b.one.length - a.one.length);
  for (let pass = 0; pass < 4; pass += 1) {
    const before = text;
    for (const { one, strong: isStrong } of words) {
      const word = `(?<![\\p{L}\\p{N}])${escape(one.trim())}(?![\\p{L}\\p{N}])`;
      const patterns = [
        new RegExp(`\\s*\\(\\s*${word}\\s*\\)`, "giu"),
        new RegExp(`${SET_OFF}\\s*${word}\\s*(?=,)`, "giu"),
        new RegExp(`^\\s*${word}\\s*${SET_OFF}`, "iu"),
        new RegExp(`${SET_OFF}\\s*${word}\\s*$`, "iu"),
        ...(isStrong ? [new RegExp(`^\\s*${word}\\s+`, "iu"), new RegExp(`\\s+${word}\\s*$`, "iu")] : []),
      ];
      for (const pattern of patterns) text = text.replace(pattern, " ");
    }
    if (text === before) break;
  }
  return text.replace(/\s+/g, " ").replace(/\s+,/g, ",").replace(/^[\s,:;\-–—]+|[\s,:;\-–—]+$/g, "").trim();
}

/**
 * The namer for one canvas: a frame's name, built once per canvas and then asked per frame. A frame of a device whose permanent
 * frames (Grouped Screens and User Flows) are of more than one kind gets "<variant>: <screen>"; any other keeps its label.
 */
export function frameNamer(declaration: Pick<CanvasDeclaration, "devices" | "flows">): (screen: CanvasScreen) => string {
  const kinds = new Map<CanvasDevice, Set<string>>();
  const named = new Set<string>();
  for (const flow of declaration.flows ?? []) {
    for (const screen of flow.screens ?? []) {
      named.add(screen.id);
      if (flow.reference || screen.explain) continue;
      const device = screen.device ?? DEFAULT_DEVICE;
      if (!kinds.has(device)) kinds.set(device, new Set());
      kinds.get(device)!.add(screen.fold ?? "");
    }
  }
  return (screen) => {
    const label = screen.label ?? screen.id;
    const device = screen.device ?? DEFAULT_DEVICE;
    if (!named.has(screen.id) || (kinds.get(device)?.size ?? 0) < 2) return label;
    const variant = variantName(declaration, device, screen.fold);
    const entry = declaration.devices?.[device];
    const own = DEVICE_NAME[device] ?? "Phone";
    const foldable = entry?.foldable?.trim();
    const regular = entry?.name?.trim();
    const strong = screen.fold ? (foldable ? [`${foldable} ${FOLD_WORD[screen.fold]}`, foldable] : []) : regular ? [regular] : [];
    const weak = screen.fold ? [`${own} ${FOLD_WORD[screen.fold]}`, FOLD_WORD[screen.fold], own] : [own];
    const rest = withoutDevice(label, strong, weak);
    return rest ? `${variant}: ${rest}` : variant;
  };
}

/** One frame's name: `frameNamer` for a single use. */
export const frameName = (screen: CanvasScreen, declaration: Pick<CanvasDeclaration, "devices" | "flows">) => frameNamer(declaration)(screen);
