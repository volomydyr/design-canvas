/**
 * This project's design system, as component sets: the shared parts the screens draw, grouped by what each part does.
 * `node <skill>/tool/system-generate.mjs` writes the sets from what the screens handed each part (design-canvas/generated/), and
 * `node <skill>/tool/system-capture.mjs --only <id>` photographs a set; the canvas's Design System tab draws each as a sheet:
 * states along the top, one row per variant. A set declared here wins over the generated one with its id.
 * The shared parts, and every look-alike the code has (a part built again without the shared one): each gets its own set in
 * the shared part's group, so the tab shows the system as it is. `components.mjs state` lists them; the capture fails on one
 * with no set.
 *
 * The shape of a set, to copy:
 *
 *   import { Button } from "@/components/ui/button";
 *
 *   {
 *     id: "button",                        // a slug
 *     name: "Button",                      // the part's own name, as on the tab
 *     group: "Buttons",                    // the section it sits in: Buttons, Fields, Selects, Toggles and tabs, Badges, Cards,
 *                                          // Tables, Dialogs and sheets, Menus and tooltips, Lists, Layout, or Other
 *     source: "components/ui/button.tsx",  // the file it lives in
 *     blocks: [
 *       {
 *         id: "variants",
 *         title: "Variants and states",
 *         rows: [{ id: "primary", label: "Primary", screens: 5 }, { id: "outline", label: "Outline", screens: 8 }],
 *         columns: [
 *           { id: "default", label: "Default" },
 *           { id: "hover", label: "Hover", force: "hover" },   // force: hover | focus | active, set by the capture
 *           { id: "disabled", label: "Disabled" },
 *         ],
 *         render: (row, column) => (
 *           <Button variant={row === "primary" ? "default" : "outline"} disabled={column === "disabled"}>Save Changes</Button>
 *         ),
 *       },
 *     ],
 *   }
 *
 * The content the screens really give the part (its words, its icon), never its own name. Only states the code really has;
 * `render` returns null where a combination does not exist, and the tab says "None" there. A row with `dark: true` is shot
 * on a dark ground. A dialog, sheet, menu or popover draws outside its cell: give its block `overlay: { shoot: "[role=dialog]" }`
 * (a selector for the open overlay) and it is shot alone.
 */
import type { SystemDeclaration } from "../core/system";

export const SYSTEM: SystemDeclaration = { sets: [] };
