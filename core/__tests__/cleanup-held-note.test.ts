import * as React from "react";
import { describe, expect, it, vi } from "vitest";

import type { CleanupFile } from "../cleanup";
import { layoutCleanup } from "../cleanup";
import type { CanvasComment } from "../types";

/**
 * A note on a cleanup item the audit dropped keeps a card on the Cleanup tab, so it can still be read and approved: held from the
 * note's own record until its last note goes. Likes and dislikes hold nothing.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { withHeldCleanup } = await import("../canvas-view");

const note = (id: string, screenId: string, extra: Partial<CanvasComment> = {}) =>
  ({ id, screenId, flowId: "cleanup", label: "Button and Pill Button look and work alike", route: "components/ui/button.tsx", state: null, region: { xPct: 1, yPct: 1, wPct: 10, hPct: 10 }, image: "", note: "Keep the pill", createdAt: "2026-11-06T00:00:00Z", ...extra }) as CanvasComment;
const audit: CleanupFile = { items: [{ id: "unused-1a2b3c4d5e", kind: "unused", title: "Chip is not used", suggestion: "Remove it", pictures: [], screens: [], files: ["components/ui/chip.tsx"] }] };

describe("withHeldCleanup", () => {
  it("keeps a card for a dropped item while a note on it waits, in its own section", () => {
    const shown = withHeldCleanup(audit, [note("c3", "cleanup:alike-9f8e7d6c5b")]);
    expect(shown.items.map((item) => item.id)).toEqual(["unused-1a2b3c4d5e", "alike-9f8e7d6c5b"]);
    expect(shown.items[1]).toMatchObject({ kind: "alike", title: "Button and Pill Button look and work alike", files: ["components/ui/button.tsx"], pictures: [] });
    /* It is drawn: a card the pin sits on. */
    const laid = layoutCleanup(shown).sections.flatMap((section) => section.items.map((item) => item.item.id));
    expect(laid).toContain("alike-9f8e7d6c5b");
  });
  it("holds nothing for a verdict, an item the audit still has, or no note at all", () => {
    expect(withHeldCleanup(audit, [note("c4", "cleanup:alike-9f8e7d6c5b", { kind: "like" })])).toBe(audit);
    expect(withHeldCleanup(audit, [note("c5", "cleanup:unused-1a2b3c4d5e")])).toBe(audit);
    expect(withHeldCleanup(audit, [note("c6", "settings-missing")])).toBe(audit);
  });
});
