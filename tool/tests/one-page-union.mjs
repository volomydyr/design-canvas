/**
 * A one-page app's canvases (one per place its navigation leads) read as one, for checks that hold across all of them: every
 * flow and section of every canvas, in canvas order. Boundary cards (`explain`, `explainKind: "canvas:<slug>"`) stand where a
 * journey goes on in another canvas: a press between two canvases is drawn from its screen to the card of the canvas it lands
 * in, and in that canvas from the card of the canvas it came from to the screen it lands on.
 */
import { collapseTemplates, mergeReturns, pageCanvases } from "../page-canvases.mjs";

export function unionOf(run, options = { taken: ["design-system", "product"] }) {
  const canvases = pageCanvases(structuredClone(run), options);
  const explored = {
    ...canvases[0].explored,
    kinds: canvases.flatMap((one) => one.explored.kinds),
    flows: canvases.flatMap((one) => one.explored.flows),
  };
  return { canvases, explored, slugs: canvases.map((one) => one.slug) };
}

/** The screens a run keeps once one template's other instances are shown once. */
export function keptScreens(run) {
  const flow = run.flows[0];
  const returned = mergeReturns(flow.screens, flow.edges ?? []);
  return collapseTemplates(returned.screens, returned.edges).screens;
}

/** A frame that is a boundary card: the slug of the canvas it opens, else null. */
export const cardSlug = (screen) => (screen?.explain && String(screen.explainKind ?? "").startsWith("canvas:") ? screen.explainKind.slice("canvas:".length) : null);

/** Each real frame's canvas slug (no repeats, no cards). */
export function canvasOfIds(canvases) {
  const out = new Map();
  for (const canvas of canvases)
    for (const flow of canvas.explored.flows) for (const one of flow.screens) if (!one.repeats && !one.explain) out.set(one.id, canvas.slug);
  return out;
}

/**
 * Every arrow drawn in every canvas, its ends read as what they show: a frame shown again is the screen it repeats, a boundary
 * card is `{ card: <slug> }` (`from` or `to` is then null).
 */
export function arrowsOf(canvases) {
  return canvases.flatMap((canvas) =>
    canvas.explored.flows.flatMap((flow) => {
      const byId = new Map(flow.screens.map((one) => [one.id, one]));
      const end = (id) => (cardSlug(byId.get(id)) ? { card: cardSlug(byId.get(id)) } : { id: byId.get(id)?.repeats ?? id });
      return flow.edges.map((edge) => {
        const ends = [end(edge.from), end(edge.to)];
        return { ...edge, canvas: canvas.slug, flow: flow.title, ends, from: ends[0].id ?? null, to: ends[1].id ?? null };
      });
    }),
  );
}

/**
 * The arrows that draw one recorded press: the press itself between two frames, or, where it crosses canvases, from its
 * screen to the card of the canvas it lands in, or from the card of the canvas it comes from to the screen it lands on.
 * `where` is `canvasOfIds`.
 */
export function drawnAs(arrows, where, recorded, label = recorded.label) {
  const covers = (end, id) => (end.id ? end.id === id : end.card === where.get(id));
  return arrows.filter((arrow) => arrow.label === label && !(arrow.ends[0].card && arrow.ends[1].card) && covers(arrow.ends[0], recorded.from) && covers(arrow.ends[1], recorded.to));
}
