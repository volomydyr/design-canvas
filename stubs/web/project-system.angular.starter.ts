/**
 * This Angular app's design system, as component sets: the shared parts the screens draw, grouped by what each part does. The
 * specimen (design-canvas/project/system-specimen.angular.ts) draws each set's cells in the page slot, and
 * `node <skill>/tool/system-capture.mjs --only <id>` photographs a set; the canvas's Design System tab draws each as a sheet:
 * states along the top, one row per variant. It is the Angular form of design-canvas/project/system.tsx, whose comment says
 * what a set holds.
 *
 * The shape of a set, to copy:
 *
 *   import { ButtonComponent } from "../../src/app/button/button.component";
 *
 *   {
 *     id: "button",
 *     name: "Button",
 *     group: "Buttons",
 *     source: "src/app/button/button.component.ts",
 *     blocks: [
 *       {
 *         id: "variants",
 *         title: "Variants and states",
 *         rows: [{ id: "primary", label: "Primary", screens: 5 }],
 *         columns: [{ id: "default", label: "Default" }, { id: "hover", label: "Hover", force: "hover" }, { id: "disabled", label: "Disabled" }],
 *         render: (row, column) => ({ component: ButtonComponent, inputs: { tone: row, disabled: column === "disabled" }, text: "Save Changes" }),
 *       },
 *     ],
 *   }
 */
import { GENERATED } from "../generated/system.angular";
import type { SystemDeclaration } from "./system-specimen.angular";

export const SYSTEM: SystemDeclaration = { sets: [] };

/* The sets written from the code (system-generate.mjs); a set declared above with the same id wins. */
SYSTEM.sets.push(...GENERATED.sets.filter((one) => !SYSTEM.sets.some((own) => own.id === one.id)));
