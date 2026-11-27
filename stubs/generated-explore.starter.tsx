/**
 * Every exploration option the app renders, keyed `<slug>/<question>/<option>`. Written by `snap.mjs --explore` from the files
 * under design-canvas/project/explore/; this empty list is what the option page compiles against before the first round.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import type { ReactNode } from "react";

/* A state takes the real screen's props when the option is drawn inside it (`CanvasSlot`), and nothing on a page of its own. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const OPTIONS: Record<string, { page?: boolean | string; states?: Record<string, (props?: any) => ReactNode> }> = {};
