/* Plain JavaScript with no imports, so the viewer, the server and the tools all read the same rule. */

/** A comment on a component's card on the Design System tab is filed under `system:<set id>`, not under a screen. */
export const SYSTEM_SCREEN = "system:";
/** The design system set a comment is about, or null for a comment on a screen. */
export const systemSetOf = (screenId) =>
  typeof screenId === "string" && screenId.startsWith(SYSTEM_SCREEN) ? screenId.slice(SYSTEM_SCREEN.length) : null;

/** A comment or a verdict on an item of the Design System's Cleanup tab is filed under `cleanup:<item id>`. */
export const CLEANUP_SCREEN = "cleanup:";
/** The cleanup item a comment is about, or null. */
export const cleanupItemOf = (screenId) =>
  typeof screenId === "string" && screenId.startsWith(CLEANUP_SCREEN) ? screenId.slice(CLEANUP_SCREEN.length) : null;
