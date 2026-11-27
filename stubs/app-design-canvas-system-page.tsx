"use client";
/**
 * Route stub for the design system's specimen page, at `/design-canvas/system/<set>`. Next's router requires a file
 * here; the page itself lives in `design-canvas/core/system-specimen.tsx` (one of the three core files the app compiles,
 * kept current by the installer), and the sets in `design-canvas/project/system.tsx`. It is the one canvas page in the
 * app, because it renders the project's own components. Nobody reviews this page: `system-capture.mjs` photographs it.
 *
 * The specimen reads no router, so this stub hands it Next's: the sets this route names, and Next's own not-found answer for
 * a build where the tool must not exist.
 *
 * A client page, because each set renders its cells with functions, and functions do not cross from server to client.
 *
 * The parts are drawn inside the layout most of the app's pages share (`SpecimenFrame`, written by system-generate.mjs), so each
 * part has what those pages give it: the signed-in user, the app's settings, its providers.
 *
 * DELETE WITH: the `design-canvas/` folder.
 */
import { notFound, useParams } from "next/navigation";

import { SystemSpecimen } from "../../../../design-canvas/core/system-specimen";
import { canvasHidden } from "../../../../design-canvas/core/types";
import { SpecimenFrame } from "../../../../design-canvas/generated/system-frame";
import { SYSTEM } from "../../../../design-canvas/project/system";

export default function DesignCanvasSystemPage() {
  const params = useParams<{ set: string }>();
  /* Where the tool must not exist, Next's not-found answer comes before the frame, which may wait on the app's own data. */
  if (canvasHidden()) notFound();
  return (
    <SpecimenFrame>
      <SystemSpecimen system={SYSTEM} ids={params?.set ?? ""} notFound={notFound} />
    </SpecimenFrame>
  );
}
