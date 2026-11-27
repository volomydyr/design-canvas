import { describe, expect, it } from "vitest";

import { CANVAS_REQUESTS, requestDone, requestLabel, requestPrompt } from "../handoff";
import type { CanvasDeclaration } from "../types";

/**
 * A request's prompt is fixed wording per id: what the reviewer pressed, on which canvas and device, and the section of SKILL.md
 * to follow, closed by starting the wait again. The waiter prints it for a press it takes; Copy puts the same text on the
 * clipboard. A frame's id and label come from the declaration and are quoted as data, never put into a command.
 */
const screen = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: id, route: `/${id}`, kind: "Pages", ...extra });
const TRIPS = {
  title: "Trips",
  viewport: { w: 1440, h: 900 },
  flows: [{ id: "f", title: "Flow", screens: [screen("list", { label: 'Trip "list"; rm -rf ~' })], edges: [] }],
} as unknown as CanvasDeclaration;
const SYSTEM = { title: "Design System", flows: [], system: true } as unknown as CanvasDeclaration;
const WAIT = " When it is done, start node <skill>/tool/wait-handoff.mjs --canvas trips in the background again, so the reviewer's next press reaches you. <skill> is the design-canvas skill's folder.";

describe("a request's prompt", () => {
  it("labels each request with fixed words, a device's own word where it is for one device", () => {
    expect(CANVAS_REQUESTS.map((id) => requestLabel({ id, device: "phone" }))).toEqual([
      "Build Design System",
      "Run Cleanup",
      "Capture Phone Screens",
      "Capture Screens",
      "Build User Flows",
      "Explore Options",
      "Build Phone Options",
      "Add Original",
    ]);
    expect(requestLabel({ id: "capture-device", device: "tablet" })).toBe("Capture Tablet Screens");
    expect(requestLabel({ id: "build-device-options", device: "tablet" })).toBe("Build Tablet Options");
  });

  it("says what was pressed, where, and which section to follow, and closes by waiting again", () => {
    expect(requestPrompt({ request: { id: "capture-device", device: "phone" }, canvas: "trips", declaration: TRIPS })).toBe(
      `The reviewer pressed Capture Phone Screens on the trips canvas, which has no phone screens yet. Explore and capture its pages at the phone size by following "One command: the canvas generates itself" in the design-canvas skill's SKILL.md: node <skill>/tool/snap.mjs --canvas trips --phone. Anything you need from the reviewer, ask in the chat.${WAIT}`,
    );
    expect(requestPrompt({ request: { id: "build-user-flows", device: "desktop" }, canvas: "trips", declaration: TRIPS })).toContain(
      'on the User Flows tab of the trips canvas, with the desktop in view, which shows no flows yet',
    );
  });

  it("asks what to explore in the chat before building anything", () => {
    const text = requestPrompt({ request: { id: "explore-options", device: "desktop" }, canvas: "trips", declaration: TRIPS });
    expect(text).toContain("Before you build anything, ask the reviewer in the chat which screen they want options for and what to explore.");
    expect(text).toContain('"Explorations"');
  });

  it("asks the Design System's scope question in the chat before the first build", () => {
    const text = requestPrompt({ request: { id: "build-design-system", device: "desktop" }, canvas: "design-system", declaration: SYSTEM, waitOn: "trips" });
    expect(text).toContain('"The Design System canvas"');
    expect(text).toContain("system-generate.mjs --estimate");
    expect(text).toContain("ask the reviewer that one scope question in the chat and build nothing before the answer");
    /* The wait started again is the one that took it. */
    expect(text.endsWith(WAIT)).toBe(true);
  });

  it("quotes a frame's id and label as data and never puts them into a command", () => {
    const text = requestPrompt({ request: { id: "add-original", device: "desktop", frame: "list" }, canvas: "trips", declaration: TRIPS });
    expect(text).toContain('under the frame "list" ("Trip \\"list\\"; rm -rf ~") of the trips canvas');
    expect(text).toContain('"The original beside a redesign"');
    expect(text.split("node <skill>").slice(1).every((command) => !command.includes("rm -rf"))).toBe(true);
  });

  it("puts a placeholder for a canvas name that is not plain into its commands", () => {
    const text = requestPrompt({ request: { id: "capture-screens", device: "desktop" }, canvas: "trips;rm", declaration: TRIPS });
    expect(text).toContain("node <skill>/tool/snap.mjs --canvas <slug>.");
  });

  it("knows when what a kept request asks for has arrived", () => {
    const facts = { systemBuilt: false, cleanupBuilt: false };
    expect(requestDone({ id: "capture-device", device: "phone" }, TRIPS, facts)).toBe(false);
    expect(requestDone({ id: "capture-device", device: "desktop" }, TRIPS, facts)).toBe(true);
    expect(requestDone({ id: "build-design-system", device: "desktop" }, SYSTEM, { ...facts, systemBuilt: true })).toBe(true);
    expect(requestDone({ id: "explore-options", device: "desktop" }, TRIPS, facts)).toBe(false);
    const linked = { ...TRIPS, flows: [{ ...TRIPS.flows[0], screens: [screen("list", { redesigns: "old" })] }] } as unknown as CanvasDeclaration;
    expect(requestDone({ id: "add-original", device: "desktop", frame: "list" }, linked, facts)).toBe(true);
  });
});
